import { useEffect } from "react";
import { Activity, Cpu, Gauge, MemoryStick, Thermometer } from "lucide-react";
import { SCYLLA_AURORA_TOKENS } from "../lib/themes";
import { useStudioStore } from "../stores/useStudioStore";

interface SparklineProps {
  values: number[];
  max?: number;
  stroke: string;
  height?: number;
}

function AuroraSparkline({ values, max = 100, stroke, height = 28 }: SparklineProps) {
  const width = 160;
  const safeValues = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const effectiveMax = Math.max(max, ...safeValues, 1);
  const stepX = width / Math.max(safeValues.length - 1, 1);

  const points = safeValues.map((v, idx) => {
    const x = idx * stepX;
    const clamped = Math.max(0, Math.min(effectiveMax, v));
    const y = height - 3 - (clamped / effectiveMax) * (height - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePoints = points.join(" ");
  const areaPoints = `0,${height} ${linePoints} ${width},${height}`;
  const gradId = `spark-${stroke.replace(/[^a-zA-Z0-9]/g, "")}-${height}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon points={areaPoints} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
    </svg>
  );
}

export function TelemetryHud({ variant = "compact" }: { variant?: "compact" | "expanded" }) {
  const telemetryHistory = useStudioStore((s) => s.telemetryHistory);
  const tpsHistory = useStudioStore((s) => s.tpsHistory);
  const hardware = useStudioStore((s) => s.hardware);
  const pollHardwareTelemetry = useStudioStore((s) => s.pollHardwareTelemetry);

  useEffect(() => {
    void pollHardwareTelemetry();
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void pollHardwareTelemetry();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pollHardwareTelemetry]);

  const latest = telemetryHistory[telemetryHistory.length - 1];
  const cpuSeries = telemetryHistory.map((s) => s.cpuUsagePct);
  const ramSeries = telemetryHistory.map((s) => s.ramUsagePct);
  const vramSeries = telemetryHistory.map((s) => s.vramUsagePct ?? s.gpuUsagePct ?? 0);
  const gpuUtilSeries = telemetryHistory.map((s) => s.gpuUsagePct ?? s.vramUsagePct ?? 0);

  const latestTps = tpsHistory[tpsHistory.length - 1] ?? null;
  const peakTps = tpsHistory.length > 0 ? Math.max(...tpsHistory) : null;

  if (variant === "compact") {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span
            className="text-[11px] font-mono uppercase tracking-wider flex items-center gap-1.5"
            style={{ color: "var(--scylla-muted)" }}
          >
            <Activity className="w-3.5 h-3.5 text-[#2A89A0]" /> Live Telemetry
          </span>
          <span className="text-[10px] font-mono text-[#A688F3]">
            {latest?.backend ?? hardware.recommended_backend.toUpperCase()}
          </span>
        </div>

        <div
          className="rounded-xl p-3 border space-y-2.5"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          {/* CPU & RAM */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span style={{ color: "var(--scylla-muted)" }}>CPU</span>
              <span>{latest ? `${latest.cpuUsagePct.toFixed(0)}%` : "—"}</span>
            </div>
            <AuroraSparkline
              values={cpuSeries}
              max={100}
              stroke={SCYLLA_AURORA_TOKENS.tealBlueTransition}
              height={22}
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span style={{ color: "var(--scylla-muted)" }}>RAM</span>
              <span>
                {latest
                  ? `${latest.ramUsedGb.toFixed(1)}/${latest.ramTotalGb.toFixed(0)} GB`
                  : "—"}
              </span>
            </div>
            <AuroraSparkline
              values={ramSeries}
              max={100}
              stroke={SCYLLA_AURORA_TOKENS.indigoTransition}
              height={22}
            />
          </div>

          {/* GPU / VRAM */}
          {(latest?.vramTotalGb || latest?.gpuUsagePct !== null) && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span style={{ color: "var(--scylla-muted)" }}>
                  {latest?.isUnifiedMemory ? "Unified GPU" : "VRAM"}
                </span>
                <span className="flex items-center gap-1.5">
                  {latest?.vramUsedGb !== null && latest?.vramTotalGb !== null
                    ? `${latest.vramUsedGb.toFixed(1)}/${latest.vramTotalGb.toFixed(1)} GB`
                    : `${latest?.gpuUsagePct?.toFixed(0) ?? 0}%`}
                  {latest?.gpuTempC !== null && latest?.gpuTempC !== undefined && (
                    <span className="text-[10px] text-amber-300">{latest.gpuTempC.toFixed(0)}°C</span>
                  )}
                </span>
              </div>
              <AuroraSparkline
                values={vramSeries}
                max={100}
                stroke={SCYLLA_AURORA_TOKENS.violetFrontStrands}
                height={22}
              />
            </div>
          )}

          {/* Live Tokens/sec Sparkline */}
          <div className="pt-1.5 border-t border-white/5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span style={{ color: "var(--scylla-muted)" }}>Throughput</span>
              <span className="text-[#A688F3]">
                {latestTps !== null ? `${latestTps.toFixed(1)} tok/s` : "Idle"}
              </span>
            </div>
            <AuroraSparkline
              values={tpsHistory.length > 0 ? tpsHistory : [0, 0]}
              max={Math.max(40, peakTps ?? 40)}
              stroke={SCYLLA_AURORA_TOKENS.violetHighlight}
              height={22}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {/* CPU Card */}
      <div
        className="rounded-xl p-3.5 border space-y-2"
        style={{
          backgroundColor: "var(--scylla-canvas)",
          borderColor: "var(--scylla-border)",
        }}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Cpu className="w-3.5 h-3.5 text-[#2A89A0]" /> CPU Load
          </span>
          <span className="font-mono text-sm font-semibold">
            {latest ? `${latest.cpuUsagePct.toFixed(1)}%` : "—"}
          </span>
        </div>
        <AuroraSparkline
          values={cpuSeries}
          max={100}
          stroke={SCYLLA_AURORA_TOKENS.tealBlueTransition}
          height={34}
        />
        <div className="text-[10px] font-mono truncate" style={{ color: "var(--scylla-muted)" }}>
          {hardware.physical_cores}C/{hardware.logical_cores}T · {hardware.cpu_brand}
        </div>
      </div>

      {/* RAM Card */}
      <div
        className="rounded-xl p-3.5 border space-y-2"
        style={{
          backgroundColor: "var(--scylla-canvas)",
          borderColor: "var(--scylla-border)",
        }}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <MemoryStick className="w-3.5 h-3.5 text-[#544BC8]" /> System RAM
          </span>
          <span className="font-mono text-sm font-semibold">
            {latest ? `${latest.ramUsagePct.toFixed(0)}%` : "—"}
          </span>
        </div>
        <AuroraSparkline
          values={ramSeries}
          max={100}
          stroke={SCYLLA_AURORA_TOKENS.indigoTransition}
          height={34}
        />
        <div className="text-[10px] font-mono" style={{ color: "var(--scylla-muted)" }}>
          {latest
            ? `${latest.ramUsedGb.toFixed(1)} GB used / ${latest.ramTotalGb.toFixed(1)} GB total`
            : `${hardware.total_ram_gb} GB total`}
        </div>
      </div>

      {/* GPU & VRAM Card */}
      <div
        className="rounded-xl p-3.5 border space-y-2"
        style={{
          backgroundColor: "var(--scylla-canvas)",
          borderColor: "var(--scylla-border)",
        }}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Activity className="w-3.5 h-3.5 text-[#8162E8]" />
            {latest?.isUnifiedMemory ? "Apple Unified GPU" : "GPU / VRAM"}
          </span>
          <span className="font-mono text-sm font-semibold">
            {latest?.vramUsagePct !== null && latest?.vramUsagePct !== undefined
              ? `${latest.vramUsagePct.toFixed(0)}%`
              : latest?.gpuUsagePct !== null && latest?.gpuUsagePct !== undefined
                ? `${latest.gpuUsagePct.toFixed(0)}%`
                : "CPU"}
          </span>
        </div>
        <AuroraSparkline
          values={gpuUtilSeries}
          max={100}
          stroke={SCYLLA_AURORA_TOKENS.violetFrontStrands}
          height={34}
        />
        <div
          className="text-[10px] font-mono flex items-center justify-between gap-1"
          style={{ color: "var(--scylla-muted)" }}
        >
          <span className="truncate">
            {latest?.vramUsedGb !== null && latest?.vramTotalGb !== null
              ? `${latest.vramUsedGb.toFixed(1)}/${latest.vramTotalGb.toFixed(1)} GB`
              : latest?.gpuName ?? "No discrete GPU"}
          </span>
          {latest?.gpuTempC !== null && latest?.gpuTempC !== undefined && (
            <span className="inline-flex items-center gap-0.5 text-amber-300 shrink-0">
              <Thermometer className="w-3 h-3" />
              {latest.gpuTempC.toFixed(0)}°C
            </span>
          )}
        </div>
      </div>

      {/* Tokens/sec Card */}
      <div
        className="rounded-xl p-3.5 border space-y-2"
        style={{
          backgroundColor: "var(--scylla-canvas)",
          borderColor: "var(--scylla-border)",
        }}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Gauge className="w-3.5 h-3.5 text-[#A688F3]" /> Inference Speed
          </span>
          <span className="font-mono text-sm font-semibold text-[#A688F3]">
            {latestTps !== null ? `${latestTps.toFixed(1)} t/s` : "Idle"}
          </span>
        </div>
        <AuroraSparkline
          values={tpsHistory.length > 0 ? tpsHistory : [0, 0]}
          max={Math.max(40, peakTps ?? 40)}
          stroke={SCYLLA_AURORA_TOKENS.violetHighlight}
          height={34}
        />
        <div className="text-[10px] font-mono" style={{ color: "var(--scylla-muted)" }}>
          {peakTps !== null
            ? `Peak ${peakTps.toFixed(1)} tok/s · ${tpsHistory.length} samples`
            : "Stream a local prompt to chart tok/s"}
        </div>
      </div>
    </div>
  );
}
