import dotenv from "dotenv";
dotenv.config();

import { Anthropic } from "@anthropic-ai/sdk";
import {
  MessageParam,
  Tool,
} from "@anthropic-ai/sdk/resources/messages/messages.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import readline from "readline/promises";
import express from "express";

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const SERVER_PATH = process.env.MCP_SERVER_SCRIPT as string;
if (!ANTHROPIC_API_KEY || !SERVER_PATH) {
  throw new Error("ANTHROPIC_API_KEY OR SERVER_PATH is not set");
}

class MCPClient {
  private mcp: Client;
  private anthropic: Anthropic;
  private transport: StdioClientTransport | null = null;
  private tools: Tool[] = [];
  private conversationHistory: MessageParam[] = [];

  constructor() {
    this.anthropic = new Anthropic({
      apiKey: ANTHROPIC_API_KEY,
      timeout: 60000,
    });
    this.mcp = new Client({ name: "mcp-client-cli", version: "1.0.0" });
  }

  async connectToServer(serverScriptPath: string) {
    try {
      const isJs = serverScriptPath.endsWith(".js");
      const isPy = serverScriptPath.endsWith(".py");
      if (!isJs && !isPy) {
        throw new Error("Server script must be a .js or .py file");
      }
      const command = isPy
        ? process.platform === "win32"
          ? "python"
          : "python3"
        : process.execPath;

      this.transport = new StdioClientTransport({
        command,
        args: [serverScriptPath],
      });
      await this.mcp.connect(this.transport);

      const toolsResult = await this.mcp.listTools();
      this.tools = toolsResult.tools.map((tool) => {
        return {
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema,
        };
      });
      console.log(
        "Connected to server with tools:",
        this.tools.map(({ name }) => name)
      );
    } catch (e) {
      console.error("Failed to connect to MCP server:", e);
      throw e;
    }
  }

  async processQuery(query: string) {
    try {
      // Add user message to conversation history
      this.conversationHistory.push({
        role: "user",
        content: query,
      });

      // Create a copy of conversation history for this request
      const messages = [...this.conversationHistory];

      const response = await this.anthropic.messages.create({
        model: "claude-3-5-sonnet-20241022",
        max_tokens: 1000,
        messages,
        tools: this.tools,
      });

      let finalResponse = "";
      const toolCallResults = [];

      // Process the response content
      for (const content of response.content) {
        if (content.type === "text") {
          finalResponse += content.text;
        } else if (content.type === "tool_use") {
          const toolName = content.name;
          const toolArgs = content.input as
            | { [x: string]: unknown }
            | undefined;

          console.log(`\n[Calling tool: ${toolName}]`);

          try {
            const result = await this.mcp.callTool({
              name: toolName,
              arguments: toolArgs,
            });

            toolCallResults.push({
              tool_use_id: content.id,
              type: "tool_result" as const,
              content: result.content,
            });
          } catch (toolError) {
            console.error(`Error calling tool ${toolName}:`, toolError);
            toolCallResults.push({
              tool_use_id: content.id,
              type: "tool_result" as const,
              content: `Error: ${toolError}`,
              is_error: true,
            });
          }
        }
      }

      // Add assistant message to conversation history
      this.conversationHistory.push({
        role: "assistant",
        content: response.content,
      });

      // If there were tool calls, we need to continue the conversation
      if (toolCallResults.length > 0) {
        // Add tool results to conversation
        this.conversationHistory.push({
          role: "user",
          content: toolCallResults as any,
        });

        // Get final response from Claude after tool calls
        const finalMessages = [...this.conversationHistory];
        const finalResponse = await this.anthropic.messages.create({
          model: "claude-3-5-sonnet-20241022",
          max_tokens: 1000,
          messages: finalMessages,
        });

        // Add final assistant response to history
        this.conversationHistory.push({
          role: "assistant",
          content: finalResponse.content,
        });

        // Extract text from final response
        return finalResponse.content
          .filter((content) => content.type === "text")
          .map((content) => content.text)
          .join("\n");
      }

      return finalResponse;
    } catch (error) {
      console.error("Error processing query:", error);
      throw error;
    }
  }

  async chatLoop() {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      console.log("\nMCP Client Started!");
      console.log("Type your queries or 'quit' to exit.");

      while (true) {
        try {
          const message = await rl.question("\nQuery: ");
          if (
            message.toLowerCase() === "quit" ||
            message.toLowerCase() === "exit"
          ) {
            break;
          }

          if (message.trim() === "") {
            continue;
          }

          console.log("\nProcessing...");
          const response = await this.processQuery(message);
          console.log("\nResponse:", response);
        } catch (queryError) {
          console.error("Error in query processing:", queryError);
          console.log("Continuing with next query...");
          // Continue the loop instead of breaking
        }
      }
    } catch (error) {
      console.error("Error in chat loop:", error);
    } finally {
      rl.close();
    }
  }

  async cleanup() {
    try {
      if (this.mcp) {
        await this.mcp.close();
      }
      if (this.transport) {
        await this.transport.close();
      }
    } catch (error) {
      console.error("Error during cleanup:", error);
    }
  }
}

/* async function main() {
  const mcpClient = new MCPClient();
  try {
    await mcpClient.connectToServer(SERVER_PATH);
    await mcpClient.chatLoop();
  } catch (error) {
    console.error("Fatal error:", error);
  } finally {
    await mcpClient.cleanup();
    process.exit(0);
  }
}

main().catch((error) => {
  console.error("Unhandled error:", error);
  process.exit(1);
}); */

const app = express();
app.use(express.json());

app.post("/query", async (req: any, res: any) => {
  const { query } = req.body;
  if (!query) {
    return res.status(400).json({ error: "Missing 'query' in request body" });
  }

  try {
    const mcpClient = new MCPClient();
    await mcpClient.connectToServer(SERVER_PATH);
    const response = await mcpClient.processQuery(query);
    await mcpClient.cleanup();
    res.json({ response });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`REST server listening on port ${port}`);
});
