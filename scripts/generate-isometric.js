import { writeFile } from 'node:fs/promises'

const USER = process.env.GITHUB_USERNAME || 'nith2003m'
const TOKEN = process.env.METRICS_TOKEN
const OUT = 'isometric-contributions.svg'
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const iso = (d) => d.toISOString().slice(0, 10)
const date = (s) => new Date(s + 'T12:00:00Z')
const fmt = (s) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date(s))
const number = (x) => Number(x).toLocaleString('en-US')

async function getDays() {
  if (!TOKEN) throw new Error('METRICS_TOKEN secret is missing')
  const now = new Date()
  const year = now.getUTCFullYear()
  const fromDate = year + '-01-01'
  const toDate = iso(now)
  const query = 'query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}'

  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + TOKEN,
      'Content-Type': 'application/json',
      'User-Agent': 'nith2003m-isometric-calendar'
    },
    body: JSON.stringify({
      query,
      variables: {
        login: USER,
        from: fromDate + 'T00:00:00Z',
        to: toDate + 'T23:59:59Z'
      }
    })
  })

  if (!response.ok) throw new Error('GitHub GraphQL HTTP ' + response.status + ': ' + await response.text())
  const json = await response.json()
  if (json.errors?.length) throw new Error(json.errors.map(e => e.message).join('; '))

  const calendar = json.data?.user?.contributionsCollection?.contributionCalendar
  if (!calendar) throw new Error('GitHub user or contribution calendar was not found: ' + USER)

  return calendar.weeks.flatMap(week => week.contributionDays)
    .filter(day => day.date >= fromDate && day.date <= toDate)
    .map(day => ({ date: day.date, count: Number(day.contributionCount) || 0 }))
}

function calculateStats(days) {
  const today = iso(new Date())
  const year = new Date().getUTCFullYear()
  const total = days.reduce((sum, day) => sum + day.count, 0)
  const best = days.reduce((winner, day) => day.count > (winner?.count ?? -1) ? day : winner, null)

  const sunday = date(today)
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay())
  const weekStart = iso(sunday)
  const thisWeek = days.filter(day => day.date >= weekStart && day.date <= today)
  const latest = [...days].filter(day => day.date <= today).reverse()

  let longest = 0
  let longestStart = null
  let longestEnd = null
  let run = 0
  let runStart = null

  for (const day of days) {
    if (day.count > 0) {
      if (run === 0) runStart = day.date
      run += 1
      if (run > longest) {
        longest = run
        longestStart = runStart
        longestEnd = day.date
      }
    } else {
      run = 0
      runStart = null
    }
  }

  let current = 0
  let currentStart = null
  let currentEnd = latest[0]?.date ?? today
  let index = 0

  if (latest[0]?.count === 0 && latest.length > 1) {
    currentEnd = latest[1].date
    index = 1
  }

  for (; index < latest.length; index += 1) {
    if (latest[index].count > 0) {
      current += 1
      currentStart = latest[index].date
    } else {
      break
    }
  }

  return {
    year,
    today,
    total,
    weekTotal: thisWeek.reduce((sum, day) => sum + day.count, 0),
    bestCount: Math.max(best?.count ?? 0, 0),
    bestDate: best?.date ?? today,
    longest,
    longestStart,
    longestEnd,
    current,
    currentStart,
    currentEnd,
    average: days.length ? total / days.length : 0
  }
}

function contributionColor(count, max) {
  if (count <= 0) return '#151b22'
  const ratio = count / Math.max(max, 1)
  if (ratio >= 0.75) return '#39d353'
  if (ratio >= 0.50) return '#26a641'
  if (ratio >= 0.25) return '#006d32'
  return '#0e4429'
}

function shaded(hex, factor) {
  const rgb = hex.match(/[0-9a-f]{2}/gi) || ['00', '00', '00']
  return '#' + rgb.map(value => Math.max(0, Math.min(255, Math.round(parseInt(value, 16) * factor)))
    .toString(16).padStart(2, '0')).join('')
}

function makeYearGrid(days, year) {
  const counts = new Map(days.map(day => [day.date, day.count]))
  const jan1 = date(year + '-01-01')
  const dec31 = date(year + '-12-31')
  const firstSunday = new Date(jan1)
  firstSunday.setUTCDate(firstSunday.getUTCDate() - firstSunday.getUTCDay())
  const lastSaturday = new Date(dec31)
  lastSaturday.setUTCDate(lastSaturday.getUTCDate() + (6 - lastSaturday.getUTCDay()))

  const result = []
  for (let current = new Date(firstSunday); current <= lastSaturday; current.setUTCDate(current.getUTCDate() + 1)) {
    const key = iso(current)
    result.push({
      date: key,
      count: counts.get(key) ?? 0,
      inYear: current.getUTCFullYear() === year
    })
  }
  return result
}

function drawIsoCube(cx, cy, count, maxCount, color) {
  if (count <= 0) return ''
  const halfWidth = 13
  const halfHeight = 7
  const height = 7 + Math.round(70 * Math.log1p(count) / Math.log1p(Math.max(maxCount, 1)))
  const top = [cx, cy - halfHeight - height]
  const right = [cx + halfWidth, cy - height]
  const front = [cx, cy + halfHeight - height]
  const left = [cx - halfWidth, cy - height]
  const rightBase = [cx + halfWidth, cy]
  const frontBase = [cx, cy + halfHeight]
  const leftBase = [cx - halfWidth, cy]
  const points = vertices => vertices.map(point => point.join(',')).join(' ')

  return [
    '<polygon points="' + points([left, front, frontBase, leftBase]) + '" fill="' + shaded(color, 0.48) + '" />',
    '<polygon points="' + points([right, front, frontBase, rightBase]) + '" fill="' + shaded(color, 0.30) + '" />',
    '<polygon points="' + points([top, right, front, left]) + '" fill="' + color + '" stroke="' + shaded(color, 0.82) + '" stroke-width="0.8" />'
  ].join('\n')
}

function makeSvg(days, stats) {
  const year = stats.year
  const grid = makeYearGrid(days, year)
  const maxCount = Math.max(...days.map(day => day.count), 1)
  const firstSunday = grid[0].date
  const weeks = grid.length / 7

  const isoHalfWidth = 13
  const isoHalfHeight = 7
  const isoX = 255
  const isoY = 260
  const isoFloor = []
  const isoCubes = []

  const cells = grid.map((day, index) => {
    const row = Math.floor(index / 7)
    const col = index % 7
    const x = isoX + row * isoHalfWidth - col * isoHalfWidth
    const y = isoY + row * isoHalfHeight + col * isoHalfHeight
    return { ...day, row, col, x, y }
  })

  for (const cell of cells) {
    const points = [
      [cell.x, cell.y - isoHalfHeight],
      [cell.x + isoHalfWidth, cell.y],
      [cell.x, cell.y + isoHalfHeight],
      [cell.x - isoHalfWidth, cell.y]
    ].map(point => point.join(',')).join(' ')
    const base = cell.count > 0 ? shaded(contributionColor(cell.count, maxCount), 0.42) : '#111820'
    isoFloor.push('<polygon points="' + points + '" fill="' + base + '" stroke="#202832" stroke-width="1.1" />')
  }

  for (const cell of cells) {
    if (cell.count > 0) {
      isoCubes.push(drawIsoCube(cell.x, cell.y, cell.count, maxCount, contributionColor(cell.count, maxCount)))
    }
  }

  const map = new Map(grid.map(day => [day.date, day]))
  const cellSize = 10
  const cellGap = 3
  const cellStep = cellSize + cellGap
  const gridX = 260
  const gridY = 820
  const heatmap = []
  const weekdays = []
  const monthLabels = []

  for (let row = 0; row < 7; row += 1) {
    for (let col = 0; col < weeks; col += 1) {
      const currentDate = date(firstSunday)
      currentDate.setUTCDate(currentDate.getUTCDate() + col * 7 + row)
      const day = map.get(iso(currentDate))
      const fill = day && day.inYear ? contributionColor(day.count, maxCount) : '#0d1117'
      heatmap.push('<rect x="' + (gridX + col * cellStep) + '" y="' + (gridY + row * cellStep) + '" width="' + cellSize + '" height="' + cellSize + '" rx="2" fill="' + fill + '" stroke="#242c35" stroke-width="0.7" />')
    }
  }

  for (const label of [
    { day: 1, text: 'Mon' },
    { day: 3, text: 'Wed' },
    { day: 5, text: 'Fri' }
  ]) {
    weekdays.push('<text x="' + (gridX - 48) + '" y="' + (gridY + label.day * cellStep + 9) + '" class="weekday">' + label.text + '</text>')
  }

  for (let month = 0; month < 12; month += 1) {
    const first = new Date(Date.UTC(year, month, 1))
    const column = Math.floor((first.getTime() - date(firstSunday).getTime()) / (7 * 86400000))
    const name = first.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
    monthLabels.push('<text x="' + (gridX + column * cellStep) + '" y="' + (gridY - 14) + '" class="month">' + name + '</text>')
  }

  const sunday = date(stats.today)
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay())
  const weekStart = iso(sunday) < year + '-01-01' ? year + '-01-01' : iso(sunday)
  const weekDateRange = fmt(weekStart) + ' → ' + fmt(stats.today)
  const longestRange = stats.longestStart
    ? fmt(stats.longestStart) + ' → ' + fmt(stats.longestEnd)
    : 'No active days yet'
  const currentRange = stats.currentStart
    ? fmt(stats.currentStart) + ' → ' + fmt(stats.currentEnd)
    : 'No active streak'
  const title = number(stats.total) + ' contributions in ' + year

  const svg = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1060" viewBox="0 0 1500 1060" role="img" aria-labelledby="title desc">',
    '<title id="title">' + esc(title) + '</title>',
    '<desc id="desc">Dark Montserrat-style isometric contribution chart with 3D blocks and a 2D contribution calendar for @' + esc(USER) + '.</desc>',
    '<style>',
    '@import url("https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&amp;display=swap");',
    'text { font-family: "Montserrat", Arial, sans-serif; }',
    '.bg { fill: #0d1117; }',
    '.header { fill: #f0f6fc; font-size: 30px; font-weight: 700; }',
    '.subhead { fill: #c9d1d9; font-size: 25px; font-weight: 700; }',
    '.muted { fill: #8b949e; font-size: 16px; font-weight: 500; }',
    '.tab { fill: #161b22; stroke: #30363d; stroke-width: 1.2; }',
    '.tab-selected { fill: #30363d; stroke: #8b949e; stroke-width: 1.1; }',
    '.tab-text { fill: #c9d1d9; font-size: 15px; font-weight: 700; }',
    '.year-tab { fill: #1f6feb; }',
    '.year-text { fill: #ffffff; font-size: 17px; font-weight: 700; }',
    '.stat-card { fill: #0d1117; stroke: #30363d; stroke-width: 1.5; }',
    '.stat-num { fill: #39d353; font-size: 40px; font-weight: 800; }',
    '.stat-label { fill: #f0f6fc; font-size: 17px; font-weight: 700; }',
    '.stat-date { fill: #8b949e; font-size: 14px; font-weight: 500; }',
    '.average { fill: #c9d1d9; font-size: 16px; font-weight: 500; }',
    '.green { fill: #39d353; font-weight: 800; }',
    '.streak-num { fill: #39d353; font-size: 32px; font-weight: 800; }',
    '.streak-days { fill: #39d353; font-size: 17px; font-weight: 700; }',
    '.streak-label { fill: #f0f6fc; font-size: 15px; font-weight: 700; }',
    '.streak-date { fill: #8b949e; font-size: 13px; font-weight: 500; }',
    '.month { fill: #c9d1d9; font-size: 13px; font-weight: 600; }',
    '.weekday { fill: #8b949e; font-size: 12px; font-weight: 500; }',
    '</style>',
    '<rect class="bg" width="1500" height="1060" rx="18" />',
    '<rect x="1" y="1" width="1498" height="1058" rx="18" fill="none" stroke="#30363d" stroke-width="2" />',
    '<text x="42" y="66" class="header">' + esc(title) + '</text>',
    '<g aria-label="View controls">',
    '<rect x="1030" y="34" width="54" height="32" rx="7" class="tab"/>',
    '<rect x="1087" y="34" width="54" height="32" rx="7" class="tab"/>',
    '<rect x="1144" y="34" width="64" height="32" rx="7" class="tab-selected"/>',
    '<text x="1057" y="55" text-anchor="middle" class="tab-text">2D</text>',
    '<text x="1114" y="55" text-anchor="middle" class="tab-text">3D</text>',
    '<text x="1176" y="55" text-anchor="middle" class="tab-text">Both</text>',
    '<rect x="1320" y="31" width="140" height="38" rx="8" class="year-tab"/>',
    '<text x="1390" y="56" text-anchor="middle" class="year-text">' + year + '</text>',
    '</g>',
    '<g id="isometric-floor">' + isoFloor.join('') + '</g>',
    '<g id="isometric-cubes">' + isoCubes.join('') + '</g>',
    '<text x="1055" y="142" class="subhead">Contributions</text>',
    '<rect x="1050" y="164" width="395" height="184" rx="13" class="stat-card"/>',
    '<text x="1074" y="218" class="stat-num">' + number(stats.total) + '</text>',
    '<text x="1074" y="246" class="stat-label">Total</text>',
    '<text x="1074" y="270" class="stat-date">Jan 1 → ' + fmt(stats.today) + '</text>',
    '<text x="1202" y="218" class="stat-num">' + number(stats.weekTotal) + '</text>',
    '<text x="1202" y="246" class="stat-label">This week</text>',
    '<text x="1202" y="270" class="stat-date">' + esc(weekDateRange) + '</text>',
    '<text x="1332" y="218" class="stat-num">' + number(stats.bestCount) + '</text>',
    '<text x="1332" y="246" class="stat-label">Best day</text>',
    '<text x="1332" y="270" class="stat-date">' + esc(fmt(stats.bestDate)) + '</text>',
    '<text x="1133" y="321" class="average">Average: </text>',
    '<text x="1220" y="321" class="average green">' + stats.average.toFixed(1) + '</text>',
    '<text x="1292" y="321" class="average"> / day</text>',
    '<text x="55" y="696" class="subhead">Streaks</text>',
    '<rect x="52" y="714" width="455" height="128" rx="12" class="stat-card"/>',
    '<text x="83" y="758" class="streak-num">' + stats.longest + '</text>',
    '<text x="129" y="758" class="streak-days">days</text>',
    '<text x="83" y="788" class="streak-label">Longest</text>',
    '<text x="83" y="814" class="streak-date">' + esc(longestRange) + '</text>',
    '<text x="298" y="758" class="streak-num">' + stats.current + '</text>',
    '<text x="344" y="758" class="streak-days">days</text>',
    '<text x="298" y="788" class="streak-label">Current</text>',
    '<text x="298" y="814" class="streak-date">' + esc(currentRange) + '</text>',
    '<text x="55" y="886" class="subhead">Contribution activity</text>',
    monthLabels.join(''),
    weekdays.join(''),
    '<g id="contribution-heatmap">' + heatmap.join('') + '</g>',
    '<text x="55" y="1020" class="muted">@' + esc(USER) + '</text>',
    '</svg>'
  ]
  return svg.join('\n')
}

const days = await getDays()
if (!days.length) throw new Error('GitHub returned no contribution days')
const stats = calculateStats(days)
const svg = makeSvg(days, stats)
await writeFile(OUT, svg, 'utf8')
console.log('Generated ' + OUT + ': ' + number(stats.total) + ' contributions in ' + stats.year + ' over ' + days.length + ' calendar days')
