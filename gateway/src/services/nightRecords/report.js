// Sweep all linked sessions together. Duplicate coverage counts once and conflicting labels stay unknown.
const stageIds = ['deep', 'light', 'rem', 'awake', 'sleeping', 'unknown'];
function instant(value) {
  return typeof value==='string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
}

export function summarizeSleep(records) {
  const changes = new Map();
  const add = (at, key, delta) => {
    if (!changes.has(at)) changes.set(at, []);
    changes.get(at).push([key, delta]);
  };
  for (const row of records) {
    const from = instant(row.start_time), to = instant(row.end_time);
    if (!(from < to)) continue;
    add(from, 'session', 1); add(to, 'session', -1);
    for (const s of Array.isArray(row.value_json?.stages) ? row.value_json.stages : []) {
      const start = Math.max(from, instant(s?.start_time));
      const end = Math.min(to, instant(s?.end_time));
      if (!(start < end)) continue;
      const key = stageIds.includes(s.stage) ? s.stage : 'unknown';
      add(start, key, 1); add(end, key, -1);
    }
  }
  const active = {}, segments = [], ranges = [];
  const totals = Object.fromEntries(stageIds.map(id => [id, 0]));
  let previous, totalMs = 0;
  for (const at of [...changes.keys()].sort((a,b) => a-b)) {
    if (active.session && at > previous) {
      const named = stageIds.slice(0,4).filter(key => active[key]);
      let id = named.length === 1 ? named[0] : 'unknown';
      if (!named.length && active.sleeping) id = 'sleeping';
      if (id === 'awake' && active.sleeping) id = 'unknown';
      totals[id] += at - previous; totalMs += at - previous;
      const last = segments.at(-1);
      if (last?.id === id && last.end === previous) last.end = at;
      else segments.push({id,start:previous,end:at});
      if (ranges.at(-1)?.end === previous) ranges.at(-1).end = at;
      else ranges.push({start:previous,end:at});
    }
    for (const [key,delta] of changes.get(at)) active[key] = (active[key] || 0) + delta;
    previous = at;
  }
  const confirmedMs = totalMs - totals.awake - totals.unknown;
  const namedMs = totalMs - totals.unknown - totals.sleeping;
  const status = !totalMs ? 'pending' : !namedMs ? 'unstaged' : namedMs < totalMs ? 'partial' : 'complete';
  return {status, source:totalMs ? 'health_connect' : null, ranges, segments, totalMs,
    actualSleepMs:totalMs && !totals.unknown ? confirmedMs : null,
    confirmedSleepMs:confirmedMs || (totalMs && !totals.unknown ? 0 : null),
    percentageBasis:'device_session_coverage',
    stages:stageIds.map(id => ({id, durationMs:totalMs && (namedMs || totals[id]) ? totals[id] : null,
      percentage:totalMs && (namedMs || totals[id]) ? Math.round(1000*totals[id]/totalMs)/10 : null}))};
}

const HOUR = 3600000;
const GAP = HOUR / 4;
export function summarizeHeart(points, ranges, basis, {includeChart=false}={}) {
  let min = null, max = null, sum = 0, count = 0;
  const sources = new Set(), trend = [], gaps = [], chart = [];
  const fiveMinutes = 5 * 60000;
  // The health worker returns one point per timestamp, sorted, HC preferred.
  let index = 0;
  for (const {start,end} of ranges) {
    let previous = start, bin, chartBin;
    while (index < points.length && points[index].at < end) {
      const {at,bpm,source} = points[index++];
      if (at < start) continue;
      if (at-previous >= GAP) gaps.push({start:previous,end:at});
      if (includeChart) {
        const slot = Math.floor((at-start)/fiveMinutes);
        if (chartBin?.slot !== slot) {
          chartBin = {slot,at,sum:0,count:0,connected:Boolean(chartBin) && at-previous < GAP};
          chart.push(chartBin);
        }
        chartBin.sum += bpm;
        chartBin.count++;
      }
      const hour = start + Math.floor((at-start)/HOUR)*HOUR;
      if (!bin || bin.start !== hour) {
        bin = {start:hour,end:Math.min(end,hour+HOUR),sum:0,count:0,at};
        trend.push(bin);
      }
      bin.sum += bpm; bin.count++;
      if (!min || bpm < min.bpm) min = {at,bpm};
      if (!max || bpm > max.bpm) max = {at,bpm};
      previous = at; sum += bpm; count++; sources.add(source);
    }
    if (end-previous >= GAP || previous===start && !bin) gaps.push({start:previous,end});
  }
  const mean = (s,n) => Math.round(s/n*10)/10;
  return {status:count ? 'available' : 'empty', basis,ranges,count,average:count ? mean(sum,count) : null,
    min,max,sources:[...sources],gapThresholdMs:GAP,gaps,
    trend:trend.map(({start,end,sum,count,at})=>({start,end,count,at,average:mean(sum,count)})),
    ...(includeChart && {chart:chart.map(({at,sum,count,connected})=>({at,average:mean(sum,count),connected}))})};
}
