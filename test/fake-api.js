// A pretend provider that speaks the OpenAI chat format.
const http = require('node:http')
module.exports = () =>
  new Promise((ok) => {
    const seen = [],
      s = http.createServer(async (q, r) => {
        let b = ''
        for await (const c of q) b += c
        if (q.headers.authorization !== 'Bearer good') {
          r.writeHead(401)
          return r.end('{"error":{"message":"bad key"}}')
        }
        if (q.url.endsWith('/models')) return r.end('{"data":[{"id":"m2"},{"id":"m1"}]}')
        const j = JSON.parse(b)
        seen.push(j)
        const last = j.messages.at(-1),
          t = typeof last.content === 'string' ? last.content : last.content[0].text
        r.writeHead(200, { 'content-type': 'text/event-stream' })
        const out = (d, f = null) =>
          r.write(`data: ${JSON.stringify({ choices: [{ delta: d, finish_reason: f }] })}\r\n\r\n`)
        const m = last.role === 'user' && /^tool (\w+) (.*)$/s.exec(t)
        if (m) {
          out({ tool_calls: [{ index: 0, id: 'c1', function: { name: m[1], arguments: '' } }] })
          for (const x of m[2].match(/.{1,7}/gs))
            out({ tool_calls: [{ index: 0, function: { arguments: x } }] })
          out({}, 'tool_calls')
        } else if (t === 'hang') {
          out({ content: 'Half' })
          return
        } else {
          const w = Buffer.from(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Héllo ' + (last.role === 'tool' ? `[${t}]` : t) } }] })}\n\n`,
          )
          const at = w.indexOf(0xc3) + 1
          r.write(w.subarray(0, at))
          await new Promise((d) => setTimeout(d, 20))
          r.write(w.subarray(at))
          out({}, 'stop')
        }
        r.end('data: [DONE]\n\n')
      })
    s.listen(0, '127.0.0.1', () =>
      ok({
        base: `http://127.0.0.1:${s.address().port}/v1`,
        seen,
        close: () => {
          s.closeAllConnections()
          s.close()
        },
      }),
    )
  })
