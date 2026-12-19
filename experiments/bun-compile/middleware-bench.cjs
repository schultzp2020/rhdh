// Controlled AOT-vs-JIT HTTP middleware fixture. The production RHDH build
// emits CommonJS, so this fixture intentionally uses CommonJS too.
const variant = process.env.VARIANT || "express";
const body = '{"status":"ok"}';

function sendManual(res) {
  res.statusCode = 200;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("content-length", Buffer.byteLength(body));
  res.end(body);
}

if (variant === "bare-http") {
  require("node:http")
    .createServer((req, res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      });
      res.end(body);
    })
    .listen(7100, "0.0.0.0");
} else if (variant === "bun-serve") {
  Bun.serve({
    port: 7100,
    hostname: "0.0.0.0",
    fetch() {
      return new Response(body, {
        headers: { "content-type": "application/json" },
      });
    },
  });
} else if (variant.startsWith("node-http-")) {
  const pattern = variant.slice("node-http-".length);
  require("node:http")
    .createServer((req, res) => {
      const headers = {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      };
      if (pattern === "writehead") {
        res.writeHead(200, headers);
        res.end(body);
      } else if (pattern === "setheader-end") {
        res.statusCode = 200;
        for (const [name, value] of Object.entries(headers)) {
          res.setHeader(name, value);
        }
        res.end(body);
      } else if (pattern === "write-end") {
        res.writeHead(200, headers);
        res.write(body);
        res.end();
      } else if (pattern === "end-only") {
        res.end(body);
      } else {
        throw new Error(`Unknown node-http pattern: ${pattern}`);
      }
    })
    .listen(7100, "0.0.0.0");
} else if (variant === "fast-all-manual") {
  const express = require("express");
  const helmet = require("helmet");
  const cors = require("cors");
  const compression = require("compression");
  const app = express();
  const corsMiddleware = cors();
  const compressionMiddleware = compression();
  app.use(helmet());
  app.use((req, res, next) => {
    if (req.headers.origin === undefined) {
      next();
      return;
    }
    corsMiddleware(req, res, next);
  });
  app.use((req, res, next) => {
    if (req.headers["accept-encoding"] === undefined) {
      next();
      return;
    }
    compressionMiddleware(req, res, next);
  });
  app.get("/healthcheck", (req, res) => sendManual(res));
  app.listen(7100, "0.0.0.0");
} else if (variant.endsWith("-manual")) {
  const base = variant.slice(0, -"-manual".length);
  const express = require("express");
  const helmet = require("helmet");
  const cors = require("cors");
  const compression = require("compression");
  const stringify = require("safe-stable-stringify");
  const app = express();
  if (base === "helmet" || base === "all") app.use(helmet());
  if (base === "cors" || base === "all") app.use(cors());
  if (base === "compression" || base === "all") app.use(compression());
  if (base === "express-json") app.use(express.json());
  if (base === "logging" || base === "all") {
    app.use((req, res, next) => {
      res.on("finish", () => {
        process.stdout.write(
          stringify({
            level: "info",
            message: `"${req.method} ${req.url} HTTP/${req.httpVersionMajor}.${req.httpVersionMinor}" ${res.statusCode}`,
            type: "incomingRequest",
          }) + "\n",
        );
      });
      next();
    });
  }
  if (base === "async" || base === "promise-router") {
    const handler = async (req, res) => {
      await Promise.resolve();
      sendManual(res);
    };
    if (base === "promise-router") {
      const router = require("express-promise-router")();
      router.get("/healthcheck", handler);
      app.use(router);
    } else {
      app.get("/healthcheck", handler);
    }
  } else {
    app.get("/healthcheck", (req, res) => sendManual(res));
  }
  app.listen(7100, "0.0.0.0");
} else if (variant.startsWith("express-")) {
  const pattern = variant.slice("express-".length);
  const express = require("express");
  const app = express();
  app.get("/healthcheck", (req, res) => {
    if (pattern === "send") {
      res.json({ status: "ok" });
      return;
    }
    const headers = {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    };
    if (pattern === "writehead") {
      res.writeHead(200, headers);
      res.end(body);
    } else if (pattern === "setheader-end") {
      res.statusCode = 200;
      for (const [name, value] of Object.entries(headers)) {
        res.setHeader(name, value);
      }
      res.end(body);
    } else if (pattern === "write-end") {
      res.writeHead(200, headers);
      res.write(body);
      res.end();
    } else {
      throw new Error(`Unknown express pattern: ${pattern}`);
    }
  });
  app.listen(7100, "0.0.0.0");
} else {
  const express = require("express");
  const helmet = require("helmet");
  const cors = require("cors");
  const compression = require("compression");
  const stringify = require("safe-stable-stringify");
  const app = express();

  if (variant === "helmet" || variant === "all") app.use(helmet());
  if (variant === "cors" || variant === "all") app.use(cors());
  if (variant === "compression" || variant === "all") app.use(compression());
  if (variant === "logging" || variant === "all") {
    app.use((req, res, next) => {
      res.on("finish", () => {
        process.stdout.write(
          stringify({
            level: "info",
            message: `"${req.method} ${req.url} HTTP/${req.httpVersionMajor}.${req.httpVersionMinor}" ${res.statusCode}`,
            type: "incomingRequest",
            method: req.method,
            url: req.url,
            status: res.statusCode,
          }) + "\n",
        );
      });
      next();
    });
  }

  app.get("/healthcheck", (req, res) => res.json({ status: "ok" }));
  app.listen(7100, "0.0.0.0");
}
