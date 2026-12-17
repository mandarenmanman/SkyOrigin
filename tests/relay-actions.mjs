const choose = async (p, ids) => {
  for (const id of ids) await p.$('input[value="' + id + '"]').check()
}
const credentials = async (p) => {
  await p.net()
  await p.click('net:members')
  await p.click('net:credential')
  const data = await p.code()
  await p.click('net:members')
  return data
}
const enroll = async (p, data) => {
  await p.click('net:register')
  await p.$('#incoming').fill(data)
  await p.click('net:enroll')
  await p.wait('net:settings')
}
const on = async (p) => {
  await p.click('relay:help')
  await p.click('relay:on')
}
const favoriteNode = async (p, node) => {
  await p.click('relay:add')
  await p.$('#relay-url').fill(node.url)
  await p.$('#relay-id').fill(node.id)
  await p.click('relay:addNode')
}
const listen = async (p, node) => {
  await favoriteNode(p, node)
  await p.click('relay:listen:' + node.id)
  await p
    .$('[data-do="relay:node:' + node.id + '"] small')
    .filter({ hasText: /已登记|即将到期/ })
    .waitFor()
}
const share = async (p, key, nodes) => {
  await p.click('relay:share')
  await p.$('#audience').selectOption(key)
  await choose(
    p,
    nodes.map((n) => n.id),
  )
  await p.click('relay:preview')
  await p.capture('relay-sharing')
  await p.click('relay:publish')
  const raw = await p.code()
  await p.click('relay:home')
  return raw
}
const collect = async (p, raw) => {
  await p.click('relay:import')
  await p.$('#incoming').fill(raw)
  await p.click('relay:read')
  await p.wait('relay:add')
}
const dial = async (p, raw, nodes) => {
  const { entry: e } = JSON.parse(raw)
  await p.click('relay:pick:' + e.signature)
  await choose(
    p,
    nodes.map((n) => n.id),
  )
  await p.capture('relay-guest')
  await p.click('relay:contact:' + e.signature)
}
const check = async (predicate, reason) => {
  for (let i = 0; i < 120; i++) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(reason)
}
export { credentials, enroll, on, favoriteNode, listen, share, collect, dial, check }
