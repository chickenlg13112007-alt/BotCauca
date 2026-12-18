const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const readline = require('readline')

// ================== CẤU HÌNH ==================
const config = {
  host: 'luckyvn.com',
  port: 25565,
  version: '1.21.4',
  auth: 'offline',
  owner: 'Hiyoko_2K7',
  loginPassword: '13112007',
  reconnectDelay: 1000,
  joinGap: 15000,
  debug: true,

  // ---------- Chu trình câu cá ----------
  // Ô đếm từ 0. Bot sẽ in menu ra console (log "[GUI]") -> nếu ô sai thì chỉnh lại ở đây.
  fishing: {
    enabled: true,
    interval: 60 * 1000,   // 45 phút giữa mỗi lần /cauca
    rodHotbar: 1,               // cần câu ở ô số 1 của hotbar
    command: '/cauca',

    // Menu 1: "Ngư Khố Tu Tiên"
    chestSlot: 49,              // cái rương
    bookSlot: 47,               // quyển sách -> mở menu "Ngự Cụ Các"

    // Menu 2: "Ngự Cụ Các"
    seedSlot: 11,               // hạt giống
    seedClicks: 1,             // bấm bao nhiêu lần
    seedDelay: 500,             // ms giữa các lần bấm
    invisSlot: 22,              // block tàn hình

    stepDelay: 1000,            // nghỉ giữa các bước (ms)
    closeAfter: true,           // chỉ đóng nếu menu vẫn còn mở (nếu server tự đóng thì bỏ qua)
    recast: false               // cần câu tự quăng lại sau khi bấm block tàn hình -> không cần quăng
  },

  accounts: [
    { username: 'KokkoYume' }
  ],

  // Chuỗi bước sau khi vào server (cách nhau 3 giây). Xong chuỗi này sẽ tự bắt đầu vòng câu cá.
  autoJoin: [
    '/survival',
    'click 22',
    '/tucatdo',
    '/warp linhhongudao',
    'walk forward 6',
    '/sit',
    'use 1',                    // quăng cần câu lần đầu
  ]
}
// ==============================================

const STEP_CMDS = ['say', 'use', 'click', 'close', 'jump', 'wait', 'walk', 'turn']
const WALK_SPEED = 4.317
const DIR = {
  forward: 'forward', tien: 'forward', toi: 'forward',
  back: 'back', lui: 'back',
  left: 'left', trai: 'left',
  right: 'right', phai: 'right'
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const bots = []

class Bot {
  constructor(acc, index) {
    this.acc = acc
    this.index = index
    this.name = acc.username
    this.password = acc.password || config.loginPassword
    this.autoJoin = acc.autoJoin || config.autoJoin
    this.bot = null
    this.retry = 0
    this.stopped = false
    this.following = false
    this.seqToken = 0
    this.fishToken = 0          // đổi số này = hủy vòng câu cá đang chạy
    this.fishing = false        // đang trong chế độ câu cá (tắt anti-AFK để khỏi bị đứng dậy)
    this.afkTimer = null
    this.chatQueue = []
    this.chatBusy = false
    this.nextDelay = null
  }

  log(...a) { console.log(`[${this.name}]`, ...a) }

  matches(target) {
    const t = String(target).toLowerCase()
    return t === 'all' || t === this.name.toLowerCase() || t === String(this.index + 1)
  }

  // ---------- Chat có hàng đợi ----------
  async flushChat() {
    if (this.chatBusy) return
    this.chatBusy = true
    while (this.chatQueue.length && this.bot && this.bot.entity) {
      this.bot.chat(this.chatQueue.shift())
      await sleep(1200)
    }
    this.chatBusy = false
  }
  say(text) {
    if (!this.bot || !this.bot.entity) return this.log('[!] Chưa vào server, bỏ qua:', text)
    for (let i = 0; i < text.length; i += 250) this.chatQueue.push(text.slice(i, i + 250))
    this.flushChat()
  }

  // ---------- GUI / hotbar ----------
  waitWindow(ms = 5000) {
    return new Promise((resolve) => {
      const b = this.bot
      if (!b) return resolve(null)
      const h = (w) => { clearTimeout(t); resolve(w) }
      const t = setTimeout(() => { b.removeListener('windowOpen', h); resolve(null) }, ms)
      b.once('windowOpen', h)
    })
  }
  async useHotbar(n) {
    this.bot.setQuickBarSlot(n - 1)
    await sleep(300)
    this.bot.activateItem()
  }
  async clickSlot(slot) {
    if (isNaN(slot)) return this.log('[!] Số ô không hợp lệ')
    if (!this.bot) return
    let win = this.bot.currentWindow
    if (!win) {
      this.log('[*] Đang chờ menu mở...')
      win = await this.waitWindow(10000)
    }
    if (!win) return this.log('[!] Hết 10s mà menu vẫn không mở')
    await sleep(800)
    if (!this.bot) return
    const item = win.slots[slot]
    if (!item) this.log(`[!] Ô ${slot} đang trống, vẫn thử bấm`)
    else this.log(`[*] Bấm ô ${slot}: ${item.displayName} (${item.name})`)
    try {
      await this.bot.clickWindow(slot, 0, 0)
      this.log(`[+] Đã bấm ô ${slot}`)
    } catch (e) { this.log('[!] Lỗi khi bấm ô:', e.message) }
  }
  listWindow(win) {
    this.log(`[GUI] Menu ${win.title ? JSON.stringify(win.title) : ''}`)
    win.slots.forEach((it, i) => {
      if (it && i < win.inventoryStart) this.log(`   ô ${i}: ${it.displayName} (${it.name})`)
    })
  }
  listHotbar() {
    this.log('[Hotbar]')
    for (let i = 0; i < 9; i++) {
      const it = this.bot.inventory.slots[36 + i]
      if (it) this.log(`   số ${i + 1}: ${it.displayName} (${it.name})`)
    }
  }

  // ---------- Chu trình câu cá ----------
  // Ngủ có thể hủy: trả về false nếu bị hủy giữa chừng
  async sleepCancelable(ms, token) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (token !== this.fishToken || !this.bot) return false
      await sleep(Math.min(1000, end - Date.now()))
    }
    return token === this.fishToken && !!this.bot
  }

  // Bấm 1 ô, rồi (nếu expectNext) chờ menu mới mở ra
  async clickAndNext(slot, label, expectNext, token) {
    const b = this.bot
    if (!b || token !== this.fishToken) return false
    const win = b.currentWindow
    if (!win) { this.log(`[!] Không có menu để bấm ${label}`); return false }
    const it = win.slots[slot]
    this.log(`[*] Bấm ${label} (ô ${slot})${it ? ': ' + it.displayName : ' [ô trống]'}`)
    const next = expectNext ? this.waitWindow(4000) : null
    try { await b.clickWindow(slot, 0, 0) } catch (e) { this.log('[!] Lỗi bấm:', e.message); return false }
    if (next) {
      const w = await next
      if (!w) this.log(`[!] Sau khi bấm ${label} không thấy menu mới (có thể vẫn là menu cũ)`)
    }
    await sleep(config.fishing.stepDelay)
    return token === this.fishToken && !!this.bot
  }

  // Một lượt: /cauca -> rương -> sách -> 25x hạt giống -> block tàn hình
  async fishCycle(token) {
    const f = config.fishing
    this.log('[🎣] Bắt đầu lượt /cauca')
    const w = this.waitWindow(8000)
    this.say(f.command)
    const win = await w
    if (!win) return this.log('[!] /cauca không mở menu, bỏ qua lượt này')
    await sleep(f.stepDelay)

    if (!(await this.clickAndNext(f.chestSlot, 'cái rương', false, token))) return
    if (!(await this.clickAndNext(f.bookSlot, 'quyển sách', true, token))) return

    for (let i = 1; i <= f.seedClicks; i++) {
      if (token !== this.fishToken || !this.bot || !this.bot.currentWindow) return
      try { await this.bot.clickWindow(f.seedSlot, 0, 0) } catch (e) { this.log('[!] Lỗi bấm hạt giống:', e.message) }
      this.log(`[*] Hạt giống ${i}/${f.seedClicks}`)
      await sleep(f.seedDelay)
    }
    await sleep(f.stepDelay)
    if (!(await this.clickAndNext(f.invisSlot, 'block tàn hình', false, token))) return

    if (f.closeAfter && this.bot && this.bot.currentWindow) {
      this.bot.closeWindow(this.bot.currentWindow)
      await sleep(f.stepDelay)
    }
    if (f.recast && token === this.fishToken && this.bot) {
      await this.useHotbar(f.rodHotbar)
      this.log('[+] Đã quăng lại cần câu')
    }
    this.log('[🎣] Xong lượt /cauca')
  }

  // Vòng lặp: đợi 45p -> cycle -> đợi 45p -> ...
  async fishLoop() {
    const f = config.fishing
    if (!f || !f.enabled) return
    const token = ++this.fishToken
    this.fishing = true
    this.log(`[🎣] Bắt đầu vòng câu cá, ${f.interval / 60000} phút/lần`)
    while (token === this.fishToken && this.bot) {
      if (!(await this.sleepCancelable(f.interval, token))) break
      try { await this.fishCycle(token) } catch (e) { this.log('[!] Lỗi chu trình câu cá:', e.message) }
    }
    if (token === this.fishToken) this.fishing = false
  }
  stopFish() {
    this.fishToken++
    this.fishing = false
  }

  // ---------- Di chuyển ----------
  stopMoving() {
    if (!this.bot) return
    ;['forward', 'back', 'left', 'right', 'sprint'].forEach((s) => this.bot.setControlState(s, false))
  }
  async walk(arg) {
    const parts = arg.split(/\s+/).filter(Boolean)
    const num = parts.find((p) => /^\d+(\.\d+)?$/.test(p))
    const word = parts.find((p) => !/^\d+(\.\d+)?$/.test(p))
    const dir = DIR[(word || 'forward').toLowerCase()]
    if (!dir) return this.log('[!] Hướng không hợp lệ (forward/back/left/right hoặc tien/lui/trai/phai)')
    const steps = Math.min(Math.max(parseFloat(num) || 1, 0.5), 200)
    this.stopMoving()
    this.bot.setControlState(dir, true)
    await sleep((steps / WALK_SPEED) * 1000)
    if (this.bot) this.bot.setControlState(dir, false)
    this.log(`[+] Đã đi ${dir} ~${steps} bước`)
  }
  async turn(where) {
    const y = this.bot.entity.yaw
    const map = {
      left: y + Math.PI / 2, trai: y + Math.PI / 2,
      right: y - Math.PI / 2, phai: y - Math.PI / 2,
      back: y + Math.PI, sau: y + Math.PI,
      north: 0, bac: 0,
      west: Math.PI / 2, tay: Math.PI / 2,
      south: Math.PI, nam: Math.PI,
      east: -Math.PI / 2, dong: -Math.PI / 2
    }
    const yaw = map[(where || '').toLowerCase()]
    if (yaw === undefined) return this.log('[!] Hướng quay không hợp lệ')
    await this.bot.look(yaw, 0, true)
    this.log(`[+] Đã quay ${where}`)
  }

  // ---------- Chạy bước / chuỗi bước ----------
  async runStep(s) {
    s = String(s).trim()
    if (!s || !this.bot) return
    if (s.startsWith('/')) return this.say(s)
    const [cmd, ...rest] = s.split(' ')
    const arg = rest.join(' ')
    switch (cmd.toLowerCase()) {
      case 'say': return this.say(arg)
      case 'wait': return sleep(parseInt(arg) || 1000)
      case 'walk': return this.walk(arg)
      case 'turn': return this.turn(arg)
      case 'use': { const w = this.waitWindow(3000); await this.useHotbar(parseInt(arg) || 1); await w; return }
      case 'click': return this.clickSlot(parseInt(arg))
      case 'close': return this.bot.currentWindow && this.bot.closeWindow(this.bot.currentWindow)
      case 'jump':
        this.bot.setControlState('jump', true)
        return sleep(300).then(() => this.bot && this.bot.setControlState('jump', false))
      default: return this.say(s)
    }
  }
  async runSeq(steps, token, gap) {
    for (let i = 0; i < steps.length; i++) {
      if (token !== this.seqToken || !this.bot) return false
      if (i > 0 && gap) await sleep(gap)
      if (token !== this.seqToken || !this.bot) return false
      try {
        this.log(`[>] Bước ${i + 1}/${steps.length}: ${steps[i]}`)
        await this.runStep(steps[i])
      } catch (e) { this.log(`[!] Lỗi ở bước "${steps[i]}":`, e.message) }
    }
    return true
  }

  // Chạy autoJoin xong thì bắt đầu vòng câu cá
  async joinAndFish() {
    this.stopFish()
    const token = ++this.seqToken
    const ok = await this.runSeq(this.autoJoin, token, 3000)
    if (ok && this.bot) this.fishLoop()
  }

  // ---------- Follow ----------
  startFollow() {
    const p = this.bot.players[config.owner]
    const target = p && p.entity
    if (!target) return this.log('[!] Không thấy owner (phải đứng gần bot)')
    this.following = true
    this.bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
    this.log('[+] Đang đi theo owner')
  }
  stopFollow() {
    this.following = false
    if (this.bot && this.bot.pathfinder) this.bot.pathfinder.setGoal(null)
  }

  // ---------- Xử lý lệnh của owner ----------
  async handle(message, fromChat = false) {
    if (!this.bot || !this.bot.entity) return this.log('[!] Chưa vào server')
    const msg = message.trim()
    if (!msg) return

    if (!msg.startsWith('!')) {
      if (fromChat) return
      return this.runStep(msg.startsWith('/') ? msg : `say ${msg}`)
    }

    const [cmd, ...rest] = msg.slice(1).split(' ')
    const arg = rest.join(' ').trim()
    const c = cmd.toLowerCase()

    if (STEP_CMDS.includes(c)) return this.runStep(`${c} ${arg}`.trim())

    switch (c) {
      case 'pos': {
        const p = this.bot.entity.position
        return this.say(`Toa do: ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`)
      }
      case 'hp': return this.say(`Mau: ${this.bot.health} | Doi: ${this.bot.food}`)
      case 'hotbar': return this.listHotbar()
      case 'gui': return this.bot.currentWindow ? this.listWindow(this.bot.currentWindow) : this.log('[!] Chưa có menu nào mở')
      case 'do': {
        const steps = arg.split(';').map((s) => s.trim()).filter(Boolean)
        return this.runSeq(steps, ++this.seqToken, 1500)
      }
      case 'join': // chạy lại autoJoin rồi vào vòng câu cá
        return this.joinAndFish()
      case 'fish': // bắt đầu lại vòng đợi 45p
        return this.fishLoop()
      case 'cauca': // chạy ngay 1 lượt /cauca để test
        return this.fishCycle(this.fishToken)
      case 'stopfish':
        this.stopFish()
        return this.log('[+] Đã dừng vòng câu cá')
      case 'follow': this.stopFish(); return this.startFollow()
      case 'unfollow': this.stopFollow(); return this.log('[+] Đã dừng đi theo')
      case 'stop':
        this.seqToken++
        this.stopFish()
        this.stopFollow()
        this.stopMoving()
        return this.log('[+] Đã dừng')
      case 'rejoin':
      case 'rc': {
        const sec = parseInt(arg)
        this.nextDelay = (sec > 0 ? sec : 15) * 1000
        this.log(`[*] Thoát, vào lại sau ${this.nextDelay / 1000}s`)
        return this.bot.quit()
      }
      case 'quit':
        this.stopped = true
        this.say('Tam biet!')
        return setTimeout(() => { if (this.bot) this.bot.quit() }, 1500)
      case 'help':
        return this.say('!say !walk !turn !use !click !wait !jump !do !join !fish !cauca !stopfish !follow !stop !rejoin !quit')
      default: return this.say('Lenh khong ton tai. Go !help')
    }
  }

  // Anti-AFK: tắt khi đang câu cá (nhảy/xoay sẽ làm bot đứng dậy khỏi /sit)
  startAntiAfk() {
    clearInterval(this.afkTimer)
    this.afkTimer = setInterval(() => {
      const b = this.bot
      if (!b || !b.entity || b.currentWindow || this.following || this.fishing) return
      b.look(Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.5, false)
      b.setControlState('jump', true)
      setTimeout(() => this.bot && this.bot.setControlState('jump', false), 250)
    }, 30000)
  }

  scheduleReconnect(reason) {
    clearInterval(this.afkTimer)
    this.bot = null
    this.following = false
    this.fishing = false
    this.fishToken++
    this.chatQueue.length = 0
    this.seqToken++
    if (this.stopped) {
      const i = bots.indexOf(this)
      if (i >= 0) bots.splice(i, 1)
      this.log('[*] Đã thoát hẳn')
      if (!bots.length) process.exit(0)
      return
    }
    this.retry++
    let delay
    if (this.nextDelay != null) {
      delay = this.nextDelay
      this.nextDelay = null
      this.retry = 0
    } else {
      delay = Math.min(config.reconnectDelay * this.retry, 120000) + Math.random() * 3000
    }
    this.log(`[!] Mất kết nối (${reason}). Kết nối lại sau ${(delay / 1000).toFixed(0)}s...`)
    setTimeout(() => this.connect(), delay)
  }

  connect() {
    this.log(`[*] Đang kết nối ${config.host}:${config.port}`)
    const b = mineflayer.createBot({
      host: config.host,
      port: config.port,
      username: this.name,
      version: config.version,
      auth: config.auth,
      checkTimeoutInterval: 90000,
      hideErrors: true
    })
    b.loadPlugin(pathfinder)
    this.bot = b
    let ended = false
    let loggedIn = false

    b.on('messagestr', async (text) => {
      if (config.debug && text.trim()) this.log('[SV]', text)
      if (loggedIn || !this.password) return
      const t = text.toLowerCase()
      if (t.includes('/register') || t.includes('đăng ký')) {
        loggedIn = true
        await sleep(1000)
        if (this.bot === b) b.chat(`/register ${this.password} ${this.password}`)
      } else if (t.includes('/login') || t.includes('đăng nhập')) {
        loggedIn = true
        await sleep(1000)
        if (this.bot === b) b.chat(`/login ${this.password}`)
      }
    })

    b.once('spawn', async () => {
      this.retry = 0
      b.pathfinder.setMovements(new Movements(b))
      this.log('[+] Đã vào server!')
      this.startAntiAfk()
      await sleep(5000)
      if (this.bot !== b) return
      this.joinAndFish().catch((e) => this.log('[!] Lỗi autoJoin:', e.message))
    })

    b.on('windowOpen', (win) => this.listWindow(win))

    b.on('whisper', (u, m) => { if (u === config.owner) this.handle(m) })

    b.on('chat', (u, m) => {
      if (u !== config.owner) return
      const { target, text } = parseTarget(m)
      if (this.matches(target) && text.startsWith('!')) this.handle(text, true)
    })

    b.on('kicked', (r) => this.log('[!] Bị kick:', JSON.stringify(r)))
    b.on('error', (e) => this.log('[!] Lỗi:', e.message))
    b.on('end', (reason) => { if (!ended) { ended = true; this.scheduleReconnect(reason) } })
  }
}

function parseTarget(msg) {
  const m = String(msg).trim().match(/^@(\S+)\s+([\s\S]*)$/)
  return m ? { target: m[1], text: m[2] } : { target: 'all', text: String(msg).trim() }
}

config.accounts.forEach((acc, i) => {
  const inst = new Bot(acc, i)
  bots.push(inst)
  setTimeout(() => inst.connect(), i * config.joinGap)
})

// Gõ ở terminal:
//   !cauca            -> chạy ngay 1 lượt /cauca để test
//   !fish             -> bắt đầu lại vòng đợi 45 phút
//   !stopfish         -> dừng vòng câu cá
//   @2 !walk forward 5 -> chỉ bot số 2

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const { target, text } = parseTarget(line)
  bots.filter((b) => b.matches(target)).forEach((b) => b.handle(text))
})

process.on('uncaughtException', (e) => console.log('[!] uncaught:', e.message))
process.on('unhandledRejection', (e) => console.log('[!] unhandled:', e && e.message))