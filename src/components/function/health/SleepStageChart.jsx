export default function SleepStageChart({stages,compact=false,bands=false,axisLabel="睡眠分期时间轴"}) {
  const rows = { awake: 22, rem: 58, light: 94, deep: 130, unknown: 145 };
  const labels = { awake: "清醒", rem: "快速眼动", light: "浅睡", deep: "深睡", unknown:"未分期" };
  const present = Object.keys(rows).filter(id => stages.some(stage => stage.id === id));
  const axis = bands ? present : ["awake", "rem", "light", "deep"];
  const chartHeight = bands ? 20 + axis.length * 36 : 154;
  const graphStart = compact ? 0 : 58;
  const graphWidth = compact ? 324 : 258;
  const yFor=id=>compact ? ({awake:13,rem:36,light:59,deep:82}[id] ?? 104) : bands ? 24 + axis.indexOf(id) * 36 : (rows[id] ?? rows.unknown);
  const thickness=compact || bands ? 16 : 4;
  return (
      <svg viewBox={compact ? "0 0 324 115" : `0 0 324 ${chartHeight}`} role="img" aria-label={axisLabel}>
        {!compact && axis.map((stage) => (
          <g key={stage}>
            <text x="0" y={yFor(stage) + 3}>{labels[stage]}</text>
            <line x1={graphStart} x2="316" y1={yFor(stage)} y2={yFor(stage)} />
          </g>
        ))}
        {stages.map((stage, index) => {
          const x = graphStart + stage.startRatio * graphWidth;
          const width = (stage.endRatio - stage.startRatio) * graphWidth;
          const nextStage = stages[index + 1];
          const endX = x + width;
          return (
            <g key={`${stage.id}-${stage.start}`}>
              <rect className={`is-${stage.id}`} x={x} y={yFor(stage.id) - thickness/2} width={width} height={thickness} rx={bands ? Math.min(2, width / 2) : 0} />
              {nextStage && nextStage.start === stage.end ? <line className="health-sleep-stage-link" x1={endX} x2={endX} y1={yFor(stage.id)} y2={yFor(nextStage.id)} /> : null}
            </g>
          );
        })}
      </svg>
  );
}
