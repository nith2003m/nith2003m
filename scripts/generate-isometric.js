import { writeFile } from 'node:fs/promises'

const USER = process.env.GITHUB_USERNAME || 'nith2003m'
const TOKEN = process.env.METRICS_TOKEN
const OUT = 'isometric-contributions.svg'
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const iso = (d) => d.toISOString().slice(0, 10)
const date = (s) => new Date(s + 'T12:00:00Z')
const fmt = (s) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date(s))
const shade = (hex, factor) => '#' + (hex.match(/[0-9a-f]{2}/gi) || ['eb','ed','f0']).map(v => Math.round(parseInt(v, 16) * factor).toString(16).padStart(2, '0')).join('')

async function getDays() {
  if (!TOKEN) throw new Error('METRICS_TOKEN secret is missing')
  const now = new Date()
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()))
  const fromDate = iso(from), toDate = iso(now)
  const query = `query($login:String!,$from:DateTime!,$to:DateTime!){
    user(login:$login){contributionsCollection(from:$from,to:$to){
      contributionCalendar{weeks{contributionDays{date contributionCount color}}}
    }}
  }`
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'nith2003m-isometric-calendar' },
    body: JSON.stringify({ query, variables: { login: USER, from: fromDate + 'T00:00:00Z', to: toDate + 'T23:59:59Z' } })
  })
  if (!res.ok) throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`)
  const json = await res.json()
  if (json.errors?.length) throw new Error(json.errors.map(e => e.message).join('; '))
  const calendar = json.data?.user?.contributionsCollection?.contributionCalendar
  if (!calendar) throw new Error('GitHub user or contribution calendar was not found: ' + USER)
  return calendar.weeks.flatMap(w => w.contributionDays)
    .filter(d => d.date >= fromDate && d.date <= toDate)
    .map(d => ({ date: d.date, count: d.contributionCount, color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#ebedf0' }))
}

function stats(days) {
  const total = days.reduce((s, d) => s + d.count, 0)
  const best = days.reduce((a, d) => d.count > (a?.count ?? 0) ? d : a, null)
  const today = iso(new Date())
  const sunday = date(today); sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay())
  const weekStart = iso(sunday)
  const week = days.filter(d => d.date >= weekStart && d.date <= today)
  let longest = 0, longStart = null, longEnd = null, run = 0, runStart = null
  for (const d of days) {
    if (d.count > 0) {
      if (!run) runStart = d.date
      run++
      if (run >= longest) { longest = run; longStart = runStart; longEnd = d.date }
    } else { run = 0; runStart = null }
  }
  const rev = [...days].filter(d => d.date <= today).reverse()
  let current = 0, currentStart = null, currentEnd = rev[0]?.date ?? null, i = 0
  if (rev[0]?.count === 0 && rev.length > 1) { currentEnd = rev[1].date; i = 1 }
  for (; i < rev.length; i++) {
    if (rev[i].count > 0) { current++; currentStart = rev[i].date } else break
  }
  return {
    total, max: best?.count ?? 0, bestDate: best?.date ?? '—',
    weekTotal: week.reduce((s, d) => s + d.count, 0),
    weekStart: week[0]?.date ?? weekStart, weekEnd: today,
    longest, longStart, longEnd, current, currentStart, currentEnd,
    average: days.length ? total / days.length : 0,
    from: days[0]?.date ?? today, to: days.at(-1)?.date ?? today
  }
}

function cube(cx, cy, count, max, color) {
  const u = 20, v = 10, h = count ? 4 + Math.round(116 * count / max) : 2
  const top = [cx, cy - v - h], right = [cx + u, cy - h], front = [cx, cy + v - h], left = [cx - u, cy - h]
  const rightBase = [cx + u, cy], frontBase = [cx, cy + v], leftBase = [cx - u, cy]
  const pts = a => a.map(p => p.join(',')).join(' ')
  return `<polygon points="${pts([left,front,frontBase,leftBase])}" fill="${shade(color,.68)}"/>
  <polygon points="${pts([right,front,frontBase,rightBase])}" fill="${shade(color,.42)}"/>
  <polygon points="${pts([top,right,front,left])}" fill="${color}" stroke="${shade(color,.78)}" stroke-width=".7"/>`
}

function makeSvg(days, s) {
  const u = 20, v = 10, ox = 300, oy = 205, weeks = new Map()
  for (const d of days) {
    const dt = date(d.date); dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay())
    const key = iso(dt)
    if (!weeks.has(key)) weeks.set(key, [])
    weeks.get(key).push(d)
  }
  const cols = [...weeks.values()]
  const floor = [], cubes = [], cells = []
  for (let w = 0; w < cols.length; w++) for (let d = 0; d < 7; d++) {
    const x = ox + w*u - d*u, y = oy + w*v + d*v
    const diamond = [[x,y-v],[x+u,y],[x,y+v],[x-u,y]].map(p=>p.join(',')).join(' ')
    floor.push(`<polygon points="${diamond}" fill="#fbfcfd" stroke="#d8dee4" stroke-width="1"/>`)
    const day = cols[w].find(item => date(item.date).getUTCDay() === d)
    if (day) cells.push({w,d,x,y,day})
  }
  cells.sort((a,b)=>(a.w+a.d)-(b.w+b.d)||a.w-b.w)
  for (const c of cells) cubes.push(cube(c.x,c.y,c.day.count,Math.max(s.max,1),c.day.color))
  const n = x => Number(x).toLocaleString('en-US')
  const dateRange = `${fmt(s.from)} - ${fmt(s.to)}`
  const weekRange = `${fmt(s.weekStart)} - ${fmt(s.weekEnd)}`
  const longestRange = s.longStart ? `${fmt(s.longStart)} - ${fmt(s.longEnd)}` : 'No active days'
  const currentRange = s.currentStart ? `${fmt(s.currentStart)} - ${fmt(s.currentEnd)}` : 'No current streak'
  const title = `${n(s.total)} contributions in the last year`
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="960" viewBox="0 0 1500 960" role="img" aria-labelledby="title desc">
<title id="title">${esc(title)}</title><desc id="desc">Isometric three-dimensional GitHub contribution calendar for @${esc(USER)}.</desc>
<style>
text{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif}
.main{font-size:34px;font-weight:400;fill:#24292f}.view{font-size:15px;font-weight:700;letter-spacing:1.5px;fill:#57606a}
.heading{font-size:29px;font-weight:700;fill:#24292f}.card{fill:#fff;stroke:#d0d7de;stroke-width:2}
.big{font-size:48px;font-weight:700;fill:#218739}.label{font-size:23px;font-weight:700;fill:#24292f}
.sub{font-size:20px;fill:#57606a}.average{font-size:22px;fill:#24292f}.green{fill:#218739;font-weight:700}
.streak{font-size:48px;font-weight:700;fill:#218739}.days{font-size:30px}.footer{font-size:13px;fill:#6e7781}
</style>
<rect width="100%" height="100%" fill="#fff"/>
<text x="34" y="62" class="main">${esc(title)}</text><text x="1460" y="58" text-anchor="end" class="view">ISOMETRIC CONTRIBUTIONS</text>
<g id="floor">${floor.join('')}</g><g id="cubes">${cubes.join('')}</g>
<text x="930" y="125" class="heading">Contributions</text><rect x="930" y="148" width="510" height="165" rx="12" class="card"/>
<text x="963" y="220" class="big">${n(s.total)}</text><text x="963" y="252" class="label">Total</text><text x="963" y="282" class="sub">${esc(dateRange)}</text>
<text x="1128" y="220" class="big">${n(s.weekTotal)}</text><text x="1128" y="252" class="label">This week</text><text x="1128" y="282" class="sub">${esc(weekRange)}</text>
<text x="1300" y="220" class="big">${n(s.max)}</text><text x="1300" y="252" class="label">Best day</text><text x="1300" y="282" class="sub">${esc(fmt(s.bestDate))}</text>
<text x="1135" y="354" class="average">Average:</text><text x="1250" y="354" class="average green">${s.average.toFixed(2)}</text><text x="1350" y="354" class="average">/ day</text>
<text x="72" y="758" class="heading">Streaks</text><rect x="72" y="780" width="585" height="145" rx="12" class="card"/>
<text x="105" y="842" class="streak">${s.longest} <tspan class="days">days</tspan></text><text x="105" y="877" class="label">Longest</text><text x="105" y="906" class="sub">${esc(longestRange)}</text>
<text x="355" y="842" class="streak">${s.current} <tspan class="days">days</tspan></text><text x="355" y="877" class="label">Current</text><text x="355" y="906" class="sub">${esc(currentRange)}</text>
<text x="1460" y="938" text-anchor="end" class="footer">Updated automatically from GitHub · @${esc(USER)}</text></svg>`
}

const days = await getDays()
if (!days.length) throw new Error('GitHub returned no contribution days')
const result = makeSvg(days, stats(days))
await writeFile(OUT, result, 'utf8')
console.log(`Generated ${OUT}: ${days.reduce((sum,d)=>sum+d.count,0)} contributions over ${days.length} days`)
