/**
 * PTY 冒烟测试：证明 node-pty 确实按 Electron 的 ABI 编译好了，且键入能进、输出能出。
 *
 * 用 ELECTRON_RUN_AS_NODE 让 electron 以 node 模式跑本脚本 —— 这样加载的是与应用运行时
 * 完全相同的 ABI。用普通 node 跑会因 NODE_MODULE_VERSION 不匹配而加载失败，
 * 那也正是这个测试要防的回归（漏跑 electron-rebuild）。
 *
 * 跑法：npm run test:pty
 */

const pty = require('node-pty')

const MARKER = '__PTY_SMOKE_OK__'
const TIMEOUT_MS = 10_000

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

if (!process.env.ELECTRON_RUN_AS_NODE) {
  fail('必须经 electron 运行（npm run test:pty），否则测的不是应用真正用的 ABI')
}

const child = pty.spawn(process.env.SHELL || '/bin/zsh', ['-l'], {
  name: 'xterm-256color',
  cols: 80,
  rows: 24,
  cwd: process.env.HOME,
  env: { ...process.env, TERM: 'xterm-256color' }
})

let output = ''
let done = false

const timer = setTimeout(() => {
  if (done) return
  done = true
  child.kill()
  fail(`${TIMEOUT_MS}ms 内没等到 PTY 回显 ${MARKER}；已收到：${JSON.stringify(output.slice(-200))}`)
}, TIMEOUT_MS)

child.onData((data) => {
  output += data
  // 命令本身会被 echo 一次，所以出现两次才说明 shell 真的执行了它。
  const hits = output.split(MARKER).length - 1
  if (done || hits < 2) return
  done = true
  clearTimeout(timer)
  child.kill()
  console.log(`✓ PTY 往返正常：写入命令 → shell 执行 → 输出带回 ${MARKER}`)
  process.exit(0)
})

child.onExit(({ exitCode }) => {
  if (done) return
  done = true
  clearTimeout(timer)
  fail(`shell 在测完之前就退了（exitCode=${exitCode}）`)
})

// 键入方向：把命令写进 PTY。
child.write(`echo ${MARKER}\r`)
