import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { tools } from '../commerce/schemas.js'
import { message } from '../errors.js'

export function registerMcp(app, execute) {
  function createMcp(uid, turn) {
    const mcp = new McpServer({ name: 'twiggy', version: '1.0.0' })
    for (const [
      name,
      [description, inputSchema, outputSchema],
    ] of Object.entries(tools)) {
      mcp.registerTool(
        name,
        {
          description,
          inputSchema: z.object(inputSchema).strict(),
          outputSchema: z.object(outputSchema),
        },
        async (args) => {
          try {
            const data = await execute(uid, name, args, turn)
            return {
              content: [{ type: 'text', text: JSON.stringify(data) }],
              structuredContent: data,
            }
          } catch (e) {
            return {
              isError: true,
              content: [{ type: 'text', text: message(e) }],
            }
          }
        },
      )
    }
    return mcp
  }
  app.post('/mcp', async (req, res) => {
    const mcp = createMcp(req.uid)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.on('close', () => mcp.close().catch(() => {}))
    await mcp.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  app.all('/mcp', (_, res) => res.sendStatus(405))

  return createMcp
}
