# MCP Client (REST wrapper)

A small TypeScript client that connects Claude to any [Model Context Protocol](https://modelcontextprotocol.io) server over stdio and exposes it as a REST endpoint. Based on the official MCP quickstart, extended with an HTTP API.

## How it works

`POST /query` with a question -> the client spawns your MCP server (`.js` or `.py`), lists its tools, lets Claude call them, and returns the final answer.

```bash
curl -X POST http://localhost:3000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "What is the weather in Sacramento?"}'
```

Works well with the companion [weather](https://github.com/yreisoglu/weather) MCP server.

## Getting started

```bash
npm install
npm run build
```

`.env`:

```bash
ANTHROPIC_API_KEY=your-key
MCP_SERVER_SCRIPT=/absolute/path/to/server/build/index.js
PORT=3000          # optional
```

```bash
npm run dev
```

## Notes

- Each request starts a fresh MCP server process and closes it afterwards.
- The model name in `index.ts` (`claude-3-5-sonnet-20241022`) is outdated; change it to a current model before using.
- The interactive CLI chat loop is commented out in `index.ts`; uncomment `main()` to use it instead of the REST server.
- There is no authentication on `/query`, so do not expose it publicly.
