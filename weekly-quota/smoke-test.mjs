// Local smoke test for the weekly-quota plugin: exercises the route handler
// without the DSH host. Run with the bundled node.
import { apply } from './index.js'

let route = null
const ctx = {
  inject(_deps, cb) {
    cb({
      webServer: {
        register(candidate) {
          route = candidate
          return () => {}
        },
      },
    })
  },
}

apply(ctx, { amount: 120, currency: 'CNY', timeZone: 'Asia/Shanghai', weekStartsOn: 1 })
if (route === null) throw new Error('route not registered')
console.log('route:', route.kind, route.path)

await new Promise((resolve) => {
  const res = {
    statusCode: 0,
    headers: null,
    writeHead(code, headers) {
      this.statusCode = code
      this.headers = headers
    },
    end(body) {
      console.log('status:', this.statusCode, this.headers?.['Content-Type'])
      console.log('body:', body)
      resolve()
    },
  }
  route.handler({ method: 'GET' }, res)
})
