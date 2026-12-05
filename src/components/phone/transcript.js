// Playback receipts are pieces of one spoken turn, not separate sentences.
// Keep their measured samples with the joined text; never reconstruct unheard text.
export function transcriptRows(lines = []) {
  const ordered = [...lines];
  if (ordered.length && ordered.every(line => Number.isFinite(line.message_id)))
    ordered.sort((a,b) => a.message_id-b.message_id);
  const rows=[];
  for(const line of ordered){
    if(!line.text || !['user','assistant'].includes(line.role))continue;
    const previous=rows.at(-1),segment=String(line.id).split(':')[0];
    const gap=Number(line.start_ms)-Number(previous?.end_ms);
    const sameTurn=line.turn_id && previous?.turn_id===line.turn_id;
    const legacy=!line.turn_id && !previous?.turn_id && (
      previous?.segment===segment || /:\d+$/.test(line.id) && /:\d+$/.test(previous?.lastId) && gap>=-1000 && gap<=5000);
    if(line.role==='assistant' && previous?.role===line.role && (sameTurn||legacy)){
      previous.text+=line.text;previous.lastId=line.id;
      previous.end_ms=Math.max(previous.end_ms??0,line.end_ms??0);
      previous.score.push(...(line.score||[]));
    }else rows.push({...line,lastId:line.id,segment,score:[...(line.score||[])]});
  }
  return rows;
}
