const serverStartedAt = Date.now();

const birthdayNotice = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#064b3b" />
    <title>Visit on your birthday</title>
    <style>
      * { box-sizing: border-box; }
      html, body { min-height: 100%; margin: 0; }
      body {
        display: grid;
        min-height: 100vh;
        place-items: center;
        padding: 24px;
        background: #d9f4e9;
        color: #064b3b;
        font-family: system-ui, sans-serif;
      }
      h1 { margin: 0; text-align: center; font-size: clamp(2rem, 8vw, 4rem); }
    </style>
  </head>
  <body><main><h1>Visit on your birthday</h1></main></body>
</html>`;

function getUptimeSeconds(): number {
  // Node deployments expose process.uptime(); Cloudflare Workers do not.
  return typeof process !== "undefined" && typeof process.uptime === "function"
    ? Math.floor(process.uptime())
    : Math.floor((Date.now() - serverStartedAt) / 1000);
}

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);

    // Keep the platform health check alive without connecting to MongoDB.
    if (url.pathname === "/health" && (request.method === "GET" || request.method === "HEAD")) {
      return Response.json({
        status: "ok",
        uptime: getUptimeSeconds(),
        timestamp: new Date().toISOString(),
      });
    }

    // Do not load application routes or server functions while birthday mode is paused.
    // This also prevents public and admin API calls from reaching MongoDB.
    if (url.pathname.startsWith("/api/") || request.headers.get("x-tsr-serverFn") === "true") {
      return Response.json(
        { message: "Visit on your birthday" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }

    return new Response(request.method === "HEAD" ? null : birthdayNotice, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  },
};
