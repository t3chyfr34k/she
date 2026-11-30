import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI?.trim();
if (!uri || /<[^>]+>|replace-with|your-(?:user|password|cluster)/i.test(uri)) {
  throw new Error("Set MONGODB_URI in .env before exporting wishes.");
}

const databaseMatch = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri);
const databaseName = databaseMatch?.[1]
  ? decodeURIComponent(databaseMatch[1])
  : "birthday_site";
const exportRoot = path.resolve("downloaded", "Wishes");
const extensionByType = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["video/mp4", ".mp4"],
  ["video/webm", ".webm"],
  ["audio/webm", ".webm"],
  ["audio/ogg", ".ogg"],
  ["audio/mp4", ".m4a"],
  ["audio/mpeg", ".mp3"],
  ["audio/wav", ".wav"],
  ["audio/x-wav", ".wav"],
]);

function safeName(value) {
  return (
    value
      .normalize("NFKD")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "Guest"
  );
}

function bytesFromBinary(binary) {
  return Buffer.from(binary.buffer.subarray(0, binary.position));
}

function isoDate(value) {
  const date = value instanceof Date ? value : new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? "Date not recorded" : date.toISOString();
}

const client = new MongoClient(uri, {
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
  maxPoolSize: 3,
});

try {
  await client.connect();
  const db = client.db(databaseName);
  const wishes = await db
    .collection("birthday_wishes")
    .find({})
    .sort({ createdAt: 1, _id: 1 })
    .toArray();

  await mkdir(exportRoot, { recursive: true });
  const index = [];

  for (let i = 0; i < wishes.length; i += 1) {
    const wish = wishes[i];
    const id = wish._id.toHexString();
    const folderName = `${String(i + 1).padStart(3, "0")}-${safeName(wish.name)}-${id}`;
    const wishFolder = path.join(exportRoot, folderName);
    await mkdir(wishFolder, { recursive: true });

    const text = [
      `Birthday wish for Deekshi`,
      `From: ${wish.name ?? "Guest"}`,
      `Received: ${isoDate(wish.createdAt)}`,
      "",
      wish.message ?? "",
      "",
      "Original uploaded media is included in this folder.",
    ].join("\n");
    await writeFile(path.join(wishFolder, "wish.txt"), text, "utf8");

    const mediaIds = [
      ["photo", wish.photoId],
      ["video", wish.videoId],
      ["audio", wish.audioId],
    ].filter((entry) => entry[1]);
    const mediaDocs = mediaIds.length
      ? await db
          .collection("birthday_wish_media")
          .find({ _id: { $in: mediaIds.map(([, mediaId]) => mediaId) } })
          .toArray()
      : [];
    const mediaById = new Map(mediaDocs.map((doc) => [doc._id.toHexString(), doc]));
    const manifestMedia = [];

    for (const [kind, mediaId] of mediaIds) {
      const doc = mediaById.get(mediaId.toHexString());
      if (!doc) {
        manifestMedia.push({ kind, id: mediaId.toHexString(), missing: true });
        continue;
      }
      const bytes = bytesFromBinary(doc.data);
      const normalizedType = String(doc.contentType).toLowerCase().split(";")[0].trim();
      const extension = extensionByType.get(normalizedType) ?? ".bin";
      const fileName = `${kind}-original${extension}`;
      const originalPath = path.join(wishFolder, fileName);
      await writeFile(originalPath, bytes);
      manifestMedia.push({
        kind,
        id: doc._id.toHexString(),
        file: fileName,
        contentType: doc.contentType,
        bytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });

      if (kind === "audio" && process.env.FFMPEG_PATH) {
        const mp3Name = "audio.mp3";
        const mp3Path = path.join(wishFolder, mp3Name);
        const conversion = spawnSync(
          process.env.FFMPEG_PATH,
          ["-y", "-i", originalPath, "-vn", "-codec:a", "libmp3lame", "-q:a", "2", mp3Path],
          { encoding: "utf8", windowsHide: true },
        );
        if (conversion.error) throw conversion.error;
        if (conversion.status !== 0) {
          throw new Error(`FFmpeg could not convert audio for wish ${id}: ${conversion.stderr}`);
        }
        const mp3Bytes = await readFile(mp3Path);
        manifestMedia.push({
          kind: "audio-mp3",
          id: doc._id.toHexString(),
          file: mp3Name,
          contentType: "audio/mpeg",
          bytes: mp3Bytes.byteLength,
          sha256: createHash("sha256").update(mp3Bytes).digest("hex"),
          transcodedFrom: fileName,
        });
      }
    }

    await writeFile(
      path.join(wishFolder, "manifest.json"),
      `${JSON.stringify(
        {
          wishId: id,
          name: wish.name ?? "Guest",
          message: wish.message ?? "",
          createdAt: isoDate(wish.createdAt),
          media: manifestMedia,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    index.push({ folder: folderName, name: wish.name ?? "Guest", createdAt: isoDate(wish.createdAt) });
  }

  await writeFile(
    path.join(exportRoot, "README.txt"),
    [
      "Birthday wishes export",
      "Each numbered folder contains one wish, its text, and the original uploaded media bytes.",
      "When FFMPEG_PATH is configured, audio wishes also include an audio.mp3 copy.",
      "Send the photo/video/audio file in WhatsApp and copy the wish text from wish.txt.",
      `Exported wishes: ${index.length}`,
      "",
    ].join("\n"),
    "utf8",
  );
  await writeFile(path.join(exportRoot, "index.json"), `${JSON.stringify(index, null, 2)}\n`, "utf8");
  process.stdout.write(`Exported ${index.length} wishes to ${exportRoot}\n`);
} finally {
  await client.close();
}
