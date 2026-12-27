import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { message } from '../errors.js'
import { respond } from '../agent/genie.js'

export function registerChat(app, { get, mutate }, createMcp) {
  const busy = new Set()
  app.post('/api/chat', async (req, res) => {
    const text = z.string().trim().min(1).max(500).parse(req.body.text)
    if (busy.has(req.uid))
      return res.status(409).json({ error: 'Please wait for the last reply.' })
    busy.add(req.uid)
    res.set({
      'Content-Type': 'application/x-ndjson',
      'X-Accel-Buffering': 'no',
    })
    const send = (data) => res.write(JSON.stringify(data) + '\n')
    const client = new Client({ name: 'genie', version: '1.0.0' })
    try {
      const state = await get(req.uid)
      const turn = { revision: state.revision ?? 0 }
      const mcp = createMcp(req.uid, turn)
      const [local, remote] = InMemoryTransport.createLinkedPair()
      await mcp.connect(remote)
      await client.connect(local)
      const call = async (name, args = {}) => {
        send({ tool: name, args: name === 'place_order' ? {} : args })
        const result = await client.callTool({ name, arguments: args })
        if (result.isError) throw Error(result.content[0].text)
        return result.structuredContent
      }
      if (state.offer)
        await mutate(
          req.uid,
          (s) => {
            s.offer = null
          },
          turn,
        )
      const out = await respond(text, state, call, req.body.confirmation_id)
      if (out.kind === 'declined' && state.pending)
        await mutate(
          req.uid,
          (s) => {
            s.pending = null
          },
          turn,
        )
      if (out.offer)
        await mutate(
          req.uid,
          (s) => {
            s.offer = out.offer
          },
          turn,
        )
      send({
        kind: out.kind,
        preview: out.preview,
        order: out.order,
        choices: out.choices,
        choicePrompt: out.choicePrompt,
        offline: out.offline,
      })
      for (const chunk of out.text.match(/\S+\s*/g) || []) {
        send({ text: chunk })
        if (process.env.DB_PATH !== ':memory:')
          await new Promise((resolve) => setTimeout(resolve, 18))
      }
    } catch (e) {
      send({ kind: 'error', text: message(e) })
    } finally {
      busy.delete(req.uid)
      res.end()
      await client.close()
    }
  })
}
