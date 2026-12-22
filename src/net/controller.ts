import { Atlas } from '../port/atlas'
import { dockPane } from '../port/dock'
import { portAction, portPage } from '../port/panes'
import { tradePage, tradeAction, updateLoad } from '../trade/panes'
import { current, type Reading } from './copies'
import { identity } from './vault'
import { Harbor, type Mode, type Peer } from './harbor'
import { RelayViews } from '../relay/panes'
import { findAction, findPane } from '../discovery/panes'
import { shopAction, shopPane } from '../shop/panes'
import { jadePane } from '../jade/panes'
import { talkAction, talkPane } from '../talk/panes'
import { walk, nearest, type Visitor } from '../walk'
import { collect, project, sceneIsland, type PublicView } from './visit'
import { booksPane, portPane, previewPhotos } from './panes'
import { loadPhotos } from '../photos'
import { checkedCache, type Cache } from './postcards'
import { readRecord, saveRecord } from './vault'
import { esc, key } from '../ui'
import type { Island } from '../state'
import type { Scene } from '../scene'
import type { Pane } from '../panels'

type Hooks = {
  show: (view: string, pane: Pane) => void
  exit: () => void
  info: (message: string) => void
  stored: () => boolean
  change: () => void
  screen: () => string
  pins: () => void
  save: () => boolean
}

export class PortController {
  harbor: Harbor
  atlas = new Atlas()
  private touring?: Reading
  private relay: RelayViews
  private ready?: Promise<void>
  private home: Island
  private hooks: Hooks
  private scene: Scene
  private credential = ''
  private cache?: Cache
  private outside?: Peer
  private view?: PublicView
  private avatar: Visitor = { x: 448, y: 610, name: '我' }
  constructor(s: Island, scene: Scene, hooks: Hooks) {
    this.home = s
    this.scene = scene
    this.hooks = hooks
    this.harbor = new Harbor(s, (message) => this.notify(message), hooks.save)
    this.relay = new RelayViews(this.harbor)
  }
  get sailing() {
    return !!this.view
  }
  private get shelf() {
    if (this.touring)
      return (
        'net:edition:' +
        this.harbor.byKey(this.touring.lease.keeper)?.other.islandId +
        ':' +
        this.touring.lease.signature
      )
    return this.outside ? 'net:books:' + this.outside.other.islandId : 'preview:books:' + this.home.id
  }
  get knocking() {
    return (
      !!this.harbor.introductions?.invite ||
      !!this.harbor.logbook.unread ||
      !!this.harbor.logbook.requests ||
      !!this.harbor.trade?.unread ||
      !!this.harbor.post?.unread ||
      !!this.harbor.relay?.contact.incoming ||
      !!this.harbor.finder?.incoming ||
      !!this.harbor.chats?.inbox.size ||
      !!this.harbor.chats?.unread.size ||
      [...this.harbor.peers.values()].some((p) => p.request)
    )
  }
  private badge() {
    const journal = document.querySelector('#hud [data-do=journal]')
    journal?.classList.toggle('notice', this.knocking)
    journal?.setAttribute('aria-label', this.knocking ? '手记，有新的云港消息' : '手记')
    document.querySelector('#pins [data-do=dock]')?.classList.toggle('notice', this.knocking)
  }
  private talk(screen: string, keep = false) {
    const old = document.querySelector<HTMLTextAreaElement>('#message')
    const focused = old && document.activeElement === old
    this.hooks.show(screen, talkPane(this.harbor, screen))
    this.badge()
    const log = document.querySelector<HTMLElement>('.talk-lines')
    if (log) log.scrollTop = log.scrollHeight
    const field = document.querySelector<HTMLTextAreaElement>('#message')
    if (field && old) {
      if (keep) field.value = old.value
      if (focused || !keep) {
        field.focus({ preventScroll: true })
        if (keep) field.setSelectionRange(old.selectionStart, old.selectionEnd)
      }
    }
  }
  async restoreReading() {
    const me = this.harbor.certified?.me ?? (await identity(this.home.id))
    await this.harbor.logbook.load(me)
  }
  private display(screen: string, fresh = false) {
    const h = this.harbor
    this.badge()
    if (screen.startsWith('atlas:')) {
      this.hooks.show(screen, this.atlas.pane(h, screen, fresh))
      this.atlas.mount(this.home.motion)
    } else if (screen === 'dock') this.hooks.show(screen, dockPane(this.home, h))
    else if (screen === 'find:home') this.hooks.show(screen, findPane(h, screen))
    else if (screen.startsWith('trade:')) {
      this.hooks.show(screen, tradePage(h, this.home, screen))
      if (screen.startsWith('trade:new')) {
        updateLoad(h)
        document
          .getElementById('load-preview')
          ?.closest('.pane')
          ?.addEventListener('change', () => updateLoad(h))
      }
    } else this.hooks.show(screen, portPage(h, screen, this.sailing))
  }
  private show(screen: string) {
    this.hooks.show(
      screen,
      portPane(this.harbor, this.home, screen, this.sailing, this.credential, this.cache),
    )
  }
  private notify(message?: string) {
    if (message) this.hooks.info(message)
    this.badge()
    const peer = this.outside
    if (
      this.touring &&
      (!current(this.touring.lease) ||
        this.harbor.copies.reading.get(this.touring.lease.signature) !== this.touring)
    ) {
      this.returnHome()
      this.hooks.info('本次代管接待已结束。')
      return
    }
    if (peer) {
      if (!peer.link.active || !peer.edition) {
        this.returnHome()
        return
      }
      if (this.view !== peer.edition) this.drawIsland(peer.edition)
    } else if (!this.view) {
      this.scene.guests = [...this.harbor.peers.values()].flatMap((p) => (p.visitor ? [p.visitor] : []))
      this.scene.dirty = true
    }
    const screen = this.hooks.screen()
    if (screen === 'port:intro' && !this.harbor.introductions.invite) return this.display('dock')
    if (screen === 'dock' || /^(port|trade|atlas):/.test(screen)) {
      if (/^(port:(profile|safety|bridge|intro|write)|trade:(new|confirm))/.test(screen)) return
      const y = document.querySelector('.pane')?.scrollTop || 0
      const previous = document.activeElement as HTMLElement | null
      const selected = document.querySelector<HTMLSelectElement>('#take')?.value
      this.display(screen)
      const pane = document.querySelector<HTMLElement>('.pane')
      if (pane) pane.scrollTop = y
      const picker = document.querySelector<HTMLSelectElement>('#take')
      if (selected && picker) picker.value = selected
      if (previous?.dataset.do)
        pane
          ?.querySelector<HTMLElement>('[data-do="' + CSS.escape(previous.dataset.do) + '"]')
          ?.focus({ preventScroll: true })
      return
    }
    if (screen === 'find:home') {
      const y = document.querySelector('.pane')?.scrollTop ?? 0
      this.hooks.show(screen, findPane(this.harbor, screen))
      const pane = document.querySelector('.pane')
      if (pane && !this.harbor.finder.incoming && !message) pane.scrollTop = y
      return
    }
    if (screen.startsWith('shop:')) {
      if (['shop:home', 'shop:book', 'shop:watch'].includes(screen) || screen.startsWith('shop:ticket:')) {
        void shopPane(this.harbor, screen)
          .then((p) => {
            if (screen === this.hooks.screen()) this.hooks.show(screen, p)
          })
          .catch(() => this.hooks.info('请重新核对面包铺记录。'))
      }
      return
    }
    if (screen === 'relay:home' || screen.startsWith('relay:node:') || screen === 'relay:history') {
      const y = document.querySelector('.pane')?.scrollTop ?? 0
      this.hooks.show(screen, this.relay.pane(screen))
      const next = document.querySelector('.pane')
      if (next && !this.harbor.relay.contact.incoming) next.scrollTop = y
      return
    }
    if (screen.startsWith('talk:')) {
      if (!document.getElementById('roomName')) this.talk(screen, true)
      return
    }
    if (message && (screen === 'jade:list' || screen === 'jade:inbox' || screen.startsWith('jade:entry:'))) {
      void jadePane(this.harbor, this.home, screen)
        .then(([view, pane]) => {
          if (this.hooks.screen() === screen) this.hooks.show(view, pane)
        })
        .catch(() => this.hooks.info('请重新核对玉牌。'))
      return
    }
    if (!screen.startsWith('net:')) return
    if (['import', 'register', 'credential'].includes(screen.split(':')[1])) return
    if (screen === 'net:pair' && !this.harbor.pending && !this.harbor.candidate) {
      this.show('net:chart')
      return
    }
    if (
      screen.startsWith('net:article:') &&
      this.harbor.peers
        .get(screen.split(':')[2])
        ?.edition?.books.some((b) => b[0] === screen.split(':')[3]) &&
      !message
    )
      return
    const pane = document.querySelector('.pane')
    const y = pane?.scrollTop ?? 0
    const selected = document.querySelector<HTMLSelectElement>('#reader,#collection')?.value
    const withPhotos = document.querySelector<HTMLInputElement>('#lease-photos')?.checked
    const tour = document.querySelector<HTMLSelectElement>('#lease-tour')?.value
    this.show(screen)
    const next = document.querySelector('.pane')
    if (next) next.scrollTop = y
    const picker = document.querySelector<HTMLSelectElement>('#reader,#collection')
    if (selected && picker) picker.value = selected
    const option = document.querySelector<HTMLInputElement>('#lease-photos')
    if (option && withPhotos) option.checked = true
    const hours = document.querySelector<HTMLSelectElement>('#lease-tour')
    if (hours && tour) hours.value = tour
  }
  private drawIsland(ed: PublicView) {
    this.view = ed
    this.scene.s = sceneIsland(ed)
    this.scene.s.motion = this.home.motion
    this.scene.guests = [this.avatar]
    this.scene.dirty = true
    document.querySelector('#temp')!.innerHTML =
      '<div class="placement sailing">' +
      key('net:back', '返回本岛', 'back', 'stud exit') +
      '<span>' +
      esc(this.harbor.logbook.name(ed.name)) +
      (this.touring ? ' · 代管副本' : this.outside ? ' · 只读' : ' · 预览') +
      '<br><small>点地面移动</small></span>' +
      key(this.shelf, '阅读公开书架', 'book') +
      '</div>'
    this.hooks.pins()
  }
  private enter(p?: Peer, copy?: Reading) {
    if (copy && (!copy.lease.tourUntil || !current(copy.lease))) throw Error('这份授权不包括漫游，或已过期。')
    this.touring = copy
    if (copy) this.harbor.logbook.visit({ key: copy.lease.owner, islandId: copy.lease.islandId }, 'copy')
    if (p && !p.edition) return
    this.hooks.exit()
    this.outside = p
    this.avatar = { x: 448, y: 610, name: '我' }
    document.querySelector<HTMLElement>('#hud')!.hidden = true
    this.scene.reset()
    this.drawIsland(copy?.view ?? p?.edition ?? project(this.home))
    if (p) this.harbor.move(p, this.avatar.x, this.avatar.y)
  }
  private returnHome() {
    this.outside = undefined
    this.touring = undefined
    this.view = undefined
    this.scene.s = this.home
    this.scene.guests = [...this.harbor.peers.values()].flatMap((p) => (p.visitor ? [p.visitor] : []))
    this.hooks.exit()
    this.scene.reset()
  }
  pins() {
    return (
      this.view?.lofts.map(([id, name, slot]) => ({
        id: this.shelf + ':' + id,
        name: this.harbor.logbook.name(name),
        slot,
      })) ?? []
    )
  }
  async step(x: number, y: number, hit: string) {
    const p = this.outside
    if (!this.view) return
    if (this.touring && !current(this.touring.lease)) return this.returnHome()
    const loft = this.view.lofts.find((l) => (l[2] === -1 ? hit === 'library' : hit === 'decor:' + l[2]))
    if (loft) return this.act(this.shelf + ':' + loft[0])
    if (this.view.decor.some(([i, k]) => k === 'gallery' && hit === 'decor:' + i)) {
      if (this.touring) {
        const lease = this.touring.lease
        const owner = this.harbor.peers.get(lease.islandId)
        const via = this.harbor.byKey(lease.keeper)
        if (owner) return this.act('net:list:' + lease.islandId)
        if (!lease.album || !via) return this.hooks.info('本次代管未提供明信片。')
        return this.act('net:archive:' + via.other.islandId + ':' + lease.signature)
      }
      if (!p) return this.act('preview:photos')
      if (p.link.features.includes('postcard/1')) return this.act('net:list:' + p.other.islandId)
    }
    const pointX = Math.round((x - this.scene.x) / this.scene.scale),
      pointY = Math.round((y - this.scene.y) / this.scene.scale)
    if (pointX < 100 || pointX > 1560 || pointY < 240 || pointY > 700) return
    const [tx, ty] = nearest(pointX, pointY)
    walk(this.avatar, tx, ty)
    this.scene.dirty = true
    if (p) this.harbor.move(p, tx, ty)
  }
  async file(input: HTMLInputElement) {
    const file = input.files?.[0]
    if (!file) return
    if (file.size > 48000) throw new Error('连接文件过大')
    const field = document.querySelector<HTMLTextAreaElement>('#incoming')
    if (field) field.value = await file.text()
  }
  async init() {
    if (!this.hooks.stored()) throw new Error('临时游玩无法保存身份，暂不能使用云港。')
    const h = this.harbor
    if (!this.ready)
      this.ready = h.load().catch(() => {
        this.ready = undefined
        throw new Error('无法载入云港，请使用支持 Ed25519 和本机存储的新版浏览器。')
      })
    await this.ready
  }
  async act(screen: string) {
    if (screen === 'net:back') {
      const old = this.outside
      this.returnHome()
      if (old) this.harbor.leave(old)
      return
    }
    if (screen.startsWith('preview:')) {
      const [, op, id, arg] = screen.split(':')
      if (op === 'tour') return this.enter()
      if (!this.view || this.outside) return
      const current = this.view
      const pane =
        op === 'photos'
          ? previewPhotos(await loadPhotos(), id)
          : booksPane(this.harbor, this.home, current, op, arg, true)
      if (current === this.view) this.hooks.show(screen, pane)
      return
    }
    await this.init()
    const h = this.harbor
    if (!screen.startsWith('net:review:')) h.logbook.glance.clear()
    if (screen === 'dock' || screen.startsWith('atlas:')) return this.display(screen, true)
    if (screen.startsWith('port:')) {
      if (screen.startsWith('port:stop:')) this.cache = undefined
      return this.display(await portAction(h, screen), true)
    }
    if (screen.startsWith('trade:')) {
      const next = await h.trade.serialize(() => tradeAction(h, screen))
      this.hooks.change()
      return this.display(next)
    }
    if (screen.startsWith('find:')) {
      const next = await findAction(h, screen)
      return this.hooks.show(next, findPane(h, next))
    }
    if (screen.startsWith('shop:')) {
      let next = ''
      await h.shop.serialize(async () => {
        next = await shopAction(h, screen)
      })
      const pane = await shopPane(h, next)
      this.hooks.change()
      return this.hooks.show(next, pane)
    }
    if (screen.startsWith('relay:')) {
      const next = await this.relay.act(screen)
      return this.hooks.show(next, this.relay.pane(next))
    }
    if (screen.startsWith('talk:')) {
      const next = await h.chats.serialize(() => talkAction(h, screen))
      this.talk(next)
      return
    }
    if (screen.startsWith('jade:')) {
      const [view, pane] = await jadePane(h, this.home, screen)
      this.hooks.change()
      this.hooks.show(view, pane)
      return
    }
    const [, op, id, arg] = screen.split(':')
    const p = h.peers.get(id)
    const incoming = () => document.querySelector<HTMLTextAreaElement>('#incoming')!.value.trim()
    switch (op) {
      case 'measure':
        for (const peer of h.peers.values()) peer.link.measure()
        return this.show('net:metrics')
      case 'metrics':
        await Promise.all([...h.peers.values()].map((peer) => peer.link.refreshPath()))
        return this.show('net:metrics')
      case 'resetMetrics':
        h.metrics.reset()
        return this.show('net:metrics')
      case 'grant':
        if (p)
          await h.copies.authorize(
            p,
            document.querySelector<HTMLSelectElement>('#reader')!.value,
            document.querySelector<HTMLInputElement>('#lease-photos')?.checked,
            Number(document.querySelector<HTMLSelectElement>('#lease-tour')?.value ?? 0),
          )
        return this.show('net:copies')
      case 'revoke':
        await h.copies.revoke(id)
        return this.show('net:copies')
      case 'fetch':
        if (p) h.copies.request(p, arg)
        return this.show('net:copies')
      case 'tour': {
        const r = h.copies.reading.get(arg)
        if (!p || !r || p.other.key !== r.lease.keeper || !current(r.lease)) throw Error('代管授权已结束。')
        return this.enter(undefined, r)
      }
      case 'clip': {
        const line = p?.edition?.recommendations.find((r) => r[0] === arg)
        if (!p || !line || line[3] === h.me.key) throw Error('出处已更新，请重新阅读。')
        await h.logbook.reference({ islandId: line[2], key: line[3] }, line[4], p.other.key)
        return this.show('net:reference:' + id + ':' + arg)
      }
      case 'source':
        if (p) h.findSource(p, arg)
        return this.show('net:reference:' + id + ':' + arg)
      case 'saveCopy': {
        const r = h.copies.reading.get(arg)
        if (
          !p ||
          !r ||
          !current(r.lease) ||
          p.other.key !== r.lease.keeper ||
          !collect(this.home, r.view, screen.split(':')[4], 'home')
        )
          throw new Error('这份副本已失效或已收藏。')
        this.hooks.change()
        return this.show('net:edition:' + id + ':' + arg)
      }
      case 'offer':
        await h.offer()
        return this.show('net:pair')
      case 'inspect':
        await h.inspect(incoming())
        return this.show('net:pair')
      case 'confirm':
        await h.confirm()
        return this.show(h.pending ? 'net:pair' : 'net:chart')
      case 'cancel':
        h.pending?.close('已取消直连')
        return this.show('net:chart')
      case 'discard':
        h.candidate = undefined
        return this.show(h.pending ? 'net:pair' : 'net:chart')
      case 'copy': {
        const field = document.querySelector<HTMLTextAreaElement>('#outgoing')!
        field.select()
        try {
          await navigator.clipboard.writeText(field.value)
        } catch {
          if (!document.execCommand('copy')) throw new Error('请复制选中内容或保存为文件。')
        }
        const btn = document.querySelector<HTMLButtonElement>('[data-do="net:copy"]')
        if (btn) btn.textContent = '已复制'
        return
      }
      case 'credential':
        this.credential = await h.credential()
        return this.show(screen)
      case 'enroll':
        await h.addMember(incoming())
        return this.show('net:chart')
      case 'mode':
        if (['open', 'quiet', 'closed'].includes(id)) await h.setMode(id as Mode)
        return this.show('net:settings')
      case 'photos':
        await h.togglePhotos()
        return
      case 'request':
        if (p) h.request(p)
        break
      case 'allow':
      case 'deny':
        if (p) h.admit(p, op === 'allow')
        return this.show('net:chart')
      case 'disconnect':
        p?.link.close()
        return this.show('net:chart')
      case 'leave':
        if (p) h.leave(p)
        return this.show('net:chart')
      case 'enter':
        if (p?.edition) return this.enter(p)
        break
      case 'collect': {
        const loft = document.querySelector<HTMLSelectElement>('#collection')?.value
        if (!p?.edition || !loft || !collect(this.home, p.edition, arg, loft))
          throw new Error('本页已收藏或不再公开')
        this.hooks.change()
        return this.show('net:article:' + id + ':' + arg)
      }
      case 'archive':
        if (!p) throw new Error('请重新连接代管人。')
        this.cache = undefined
        return this.show('net:pictures:' + (await h.copies.openGallery(p, arg)))
      case 'list':
        this.cache = undefined
        ;(p?.viewer ?? h.copies.via.get(id)?.viewer)?.list()
        return this.show('net:pictures:' + id)
      case 'review': {
        const op = screen.split(':')[4]
        const viewer = p?.viewer ?? h.copies.via.get(id)?.viewer
        const cache = viewer?.cache ?? this.cache
        if (
          !cache ||
          cache.index.islandId !== id ||
          !cache.index.items.some(([hash]) => hash === arg) ||
          !['peek', 'keep', 'hide', 'reset'].includes(op)
        )
          throw Error('请重新核对图片目录。')
        if (op === 'keep' && !cache.files[arg]) throw Error('看过图片后才能认可。')
        await h.logbook.review(cache.index.owner, arg, op as 'peek' | 'keep' | 'hide' | 'reset')
        if (op === 'peek') viewer?.show(arg)
        if (op === 'hide') {
          if (viewer?.selected === arg) viewer.cancel()
          delete cache.files[arg]
          await saveRecord('album:' + h.me.key + ':' + cache.index.owner, cache)
        }
        return this.show('net:pictures:' + id + ':' + arg)
      }
      case 'picture':
        ;(p?.viewer ?? h.copies.via.get(id)?.viewer)?.show(arg)
        return this.show('net:pictures:' + id + ':' + arg)
      case 'cache':
      case 'clear': {
        const member = h.chart.members.get(id)
        if (!member || h.logbook.blocked.has(member.key)) return
        const viewer = p?.viewer ?? h.copies.via.get(id)?.viewer
        if (viewer) {
          if (op === 'clear') await viewer.clear()
          return this.show('net:pictures:' + id)
        }
        const key = 'album:' + h.me.key + ':' + member.key
        const cache = await readRecord<Cache>(key)
        this.cache = await checkedCache(cache, member)
        if (op === 'clear' && this.cache) {
          this.cache.files = {}
          await saveRecord(key, this.cache)
        }
        return this.show('net:pictures:' + id)
      }
      default:
        return this.show(screen)
    }
    this.show('net:peer:' + id)
  }
}
