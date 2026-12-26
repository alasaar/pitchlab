"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { motion } from "motion/react";
import {
  Download,
  Eraser,
  FolderOpen,
  Loader2,
  MousePointer2,
  PenTool,
  Save,
  Route,
  Trash2,
  Undo2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PlayDTO, PlayItems, PlayToken } from "@/lib/types";
import { fmtDate } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* pitch geometry (viewBox 1050 x 680, ~10 px per meter)                */
/* ------------------------------------------------------------------ */

const W = 1050;
const H = 680;
const TEAM = { us: "#A3E635", opp: "#F43F5E" } as const;
type Team = "us" | "opp";
type Tool = "move" | "arrow" | "path" | "erase";

/**
 * Normalized formation presets for "us" (GK first, attacking right) on the
 * HORIZONTAL pitch: each entry is [fx, fy] as a fraction of the 1050x680
 * viewBox, kept inside fx 0.04..0.96 / fy 0.07..0.93 so every token (16px
 * radius) plus its stroke sits fully inside the touchlines at any viewport
 * size. The opponent side is mirrored around x = 0.5 (their GK near the
 * right goal, attacking left).
 */
const FORMATIONS: Record<string, [number, number][]> = {
  "4-3-3": [
    [0.05, 0.5],
    [0.2, 0.16], [0.2, 0.38], [0.2, 0.62], [0.2, 0.84],
    [0.46, 0.28], [0.46, 0.5], [0.46, 0.72],
    [0.75, 0.18], [0.75, 0.5], [0.75, 0.82],
  ],
  "4-4-2": [
    [0.05, 0.5],
    [0.2, 0.16], [0.2, 0.38], [0.2, 0.62], [0.2, 0.84],
    [0.45, 0.14], [0.45, 0.38], [0.45, 0.62], [0.45, 0.86],
    [0.75, 0.36], [0.75, 0.64],
  ],
  "3-5-2": [
    [0.05, 0.5],
    [0.19, 0.26], [0.19, 0.5], [0.19, 0.74],
    [0.44, 0.1], [0.44, 0.3], [0.44, 0.5], [0.44, 0.7], [0.44, 0.9],
    [0.74, 0.36], [0.74, 0.64],
  ],
  "4-2-3-1": [
    [0.05, 0.5],
    [0.19, 0.16], [0.19, 0.38], [0.19, 0.62], [0.19, 0.84],
    [0.38, 0.36], [0.38, 0.64],
    [0.6, 0.18], [0.6, 0.5], [0.6, 0.82],
    [0.84, 0.5],
  ],
  "5-3-2": [
    [0.05, 0.5],
    [0.18, 0.12], [0.18, 0.31], [0.18, 0.5], [0.18, 0.69], [0.18, 0.88],
    [0.44, 0.28], [0.44, 0.5], [0.44, 0.72],
    [0.74, 0.36], [0.74, 0.64],
  ],
};

function tokensForFormation(formation: string): PlayToken[] {
  const base = FORMATIONS[formation] ?? FORMATIONS["4-3-3"];
  const us: PlayToken[] = base.map(([fx, fy], i) => ({
    team: "us" as const,
    x: Math.round(fx * W),
    y: Math.round(fy * H),
    n: i + 1,
  }));
  const opp: PlayToken[] = base.map(([fx, fy], i) => ({
    team: "opp" as const,
    x: Math.round((1 - fx) * W),
    y: Math.round(fy * H),
    n: i + 1,
  }));
  return [...us, ...opp];
}

interface Stroke {
  id: string;
  d: string;
  team: Team;
}

interface Snapshot {
  tokens: PlayToken[];
  ball: { x: number; y: number };
  arrows: Stroke[];
  paths: Stroke[];
}

const MOW_STRIPE = "#0C2113";
const TURF = "#0A1A10";
const LINE = "#A3E635";

/** The pitch markings as a pure SVG group (also used by the PNG export). */
function PitchLines() {
  const boxH = 403;
  const boxY = (H - boxH) / 2;
  const boxW = 165;
  const sixH = 183;
  const sixY = (H - sixH) / 2;
  const sixW = 55;
  // penalty arc: circle r=91.5 around the spot (x=122), clipped outside the box
  const arcDy = Math.sqrt(91.5 * 91.5 - 55 * 55);
  return (
    <g stroke={LINE} strokeOpacity={0.55} fill="none" strokeWidth={2}>
      <rect x={12} y={12} width={W - 24} height={H - 24} rx={2} />
      <line x1={W / 2} y1={12} x2={W / 2} y2={H - 12} />
      <circle cx={W / 2} cy={H / 2} r={91.5} />
      <circle cx={W / 2} cy={H / 2} r={4} fill={LINE} fillOpacity={0.55} stroke="none" />
      {/* left penalty + six-yard */}
      <rect x={12} y={boxY} width={boxW} height={boxH} />
      <rect x={12} y={sixY} width={sixW} height={sixH} />
      <circle cx={122} cy={H / 2} r={4} fill={LINE} fillOpacity={0.55} stroke="none" />
      <path
        d={`M 177 ${H / 2 - arcDy} A 91.5 91.5 0 0 1 177 ${H / 2 + arcDy}`}
      />
      {/* right penalty + six-yard */}
      <rect x={W - 12 - boxW} y={boxY} width={boxW} height={boxH} />
      <rect x={W - 12 - sixW} y={sixY} width={sixW} height={sixH} />
      <circle cx={W - 122} cy={H / 2} r={4} fill={LINE} fillOpacity={0.55} stroke="none" />
      <path
        d={`M ${W - 177} ${H / 2 - arcDy} A 91.5 91.5 0 0 0 ${W - 177} ${H / 2 + arcDy}`}
      />
      {/* corner arcs */}
      <path d="M 12 32 A 20 20 0 0 0 32 12" />
      <path d={`M ${W - 32} 12 A 20 20 0 0 0 ${W - 12} 32`} />
      <path d={`M 12 ${H - 32} A 20 20 0 0 1 32 ${H - 12}`} />
      <path d={`M ${W - 32} ${H - 12} A 20 20 0 0 1 ${W - 12} ${H - 32}`} />
    </g>
  );
}

/** Mow stripes: alternating slightly lighter green columns. */
function MowStripes() {
  const stripes = [];
  for (let i = 0; i < 10; i++) {
    if (i % 2 === 0) continue;
    stripes.push(
      <rect key={i} x={12 + (i * (W - 24)) / 10} y={12} width={(W - 24) / 10} height={H - 24} fill={MOW_STRIPE} />,
    );
  }
  return <g aria-hidden>{stripes}</g>;
}

/* ------------------------------------------------------------------ */
/* board                                                               */
/* ------------------------------------------------------------------ */

let strokeSeq = 0;
function nextId(): string {
  strokeSeq += 1;
  return `s${strokeSeq}`;
}

function curvedArrow(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  // perpendicular offset for a gentle curve
  const cx = mx + (-dy / len) * len * 0.18;
  const cy = my + (dx / len) * len * 0.18;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export function TacticsBoard() {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const boardWrapRef = useRef<HTMLDivElement | null>(null);

  const [tokens, setTokens] = useState<PlayToken[]>(() => tokensForFormation("4-3-3"));
  const [ball, setBall] = useState({ x: W / 2, y: H / 2 });
  const [arrows, setArrows] = useState<Stroke[]>([]);
  const [paths, setPaths] = useState<Stroke[]>([]);
  const [tool, setTool] = useState<Tool>("move");
  const [drawTeam, setDrawTeam] = useState<Team>("us");
  const [formation, setFormation] = useState("4-3-3");
  const [playName, setPlayName] = useState("");
  const [plays, setPlays] = useState<PlayDTO[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);

  // in-flight interactions
  const dragRef = useRef<{ type: "token" | "ball"; team?: Team; n?: number } | null>(null);
  const [pendingArrow, setPendingArrow] = useState<{ x: number; y: number; team: Team } | null>(null);
  const [draftPath, setDraftPath] = useState<{ pts: [number, number][]; team: Team } | null>(null);

  const snapshot = useCallback((): Snapshot => {
    return {
      tokens: tokens.map((t) => ({ ...t })),
      ball: { ...ball },
      arrows: arrows.map((a) => ({ ...a })),
      paths: paths.map((p) => ({ ...p })),
    };
  }, [tokens, ball, arrows, paths]);

  const pushUndo = useCallback(() => {
    setUndoStack((s) => [...s.slice(-49), snapshot()]);
  }, [snapshot]);

  const undo = () => {
    setUndoStack((s) => {
      const last = s[s.length - 1];
      if (!last) return s;
      setTokens(last.tokens);
      setBall(last.ball);
      setArrows(last.arrows);
      setPaths(last.paths);
      return s.slice(0, -1);
    });
  };

  const loadPlays = useCallback(() => {
    fetch("/api/plays")
      .then((r) => r.json())
      .then((d: PlayDTO[]) => setPlays(Array.isArray(d) ? d : []))
      .catch(() => setPlays([]));
  }, []);

  useEffect(() => {
    loadPlays();
  }, [loadPlays]);

  /* ---------------- coordinate helpers ---------------- */
  const toBoard = (e: React.PointerEvent): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const r = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * W,
      y: ((e.clientY - r.top) / r.height) * H,
    };
  };

  const tokenAt = (x: number, y: number): PlayToken | null => {
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i];
      if (Math.hypot(t.x - x, t.y - y) <= 22) return t;
    }
    return null;
  };

  /* ---------------- pointer interactions ---------------- */
  const onSvgPointerDown = (e: React.PointerEvent) => {
    const p = toBoard(e);
    svgRef.current?.setPointerCapture(e.pointerId);

    if (tool === "move") {
      const hit = tokenAt(p.x, p.y);
      if (hit) {
        pushUndo();
        dragRef.current = { type: "token", team: hit.team, n: hit.n };
        setTokens((ts) =>
          ts.map((t) => (t.team === hit.team && t.n === hit.n ? { ...t, x: p.x, y: p.y } : t)),
        );
      } else if (Math.hypot(ball.x - p.x, ball.y - p.y) <= 18) {
        pushUndo();
        dragRef.current = { type: "ball" };
        setBall(p);
      }
      return;
    }

    if (tool === "arrow") {
      const hit = tokenAt(p.x, p.y);
      if (!pendingArrow) {
        if (hit) {
          setPendingArrow({ x: hit.x, y: hit.y, team: hit.team });
        } else {
          toast.info("Arrow: click a player first, then the destination.");
        }
      } else {
        pushUndo();
        const target = hit ? { x: hit.x, y: hit.y } : p;
        setArrows((a) => [
          ...a,
          { id: nextId(), d: curvedArrow(pendingArrow.x, pendingArrow.y, target.x, target.y), team: pendingArrow.team },
        ]);
        setPendingArrow(null);
      }
      return;
    }

    if (tool === "path") {
      pushUndo();
      setDraftPath({ pts: [[p.x, p.y]], team: drawTeam });
      return;
    }
  };

  const onSvgPointerMove = (e: React.PointerEvent) => {
    const p = toBoard(e);
    const drag = dragRef.current;
    if (drag?.type === "token" && drag.n !== undefined && drag.team) {
      // match team AND jersey: both sides use numbers 1-11
      setTokens((ts) =>
        ts.map((t) => (t.team === drag.team && t.n === drag.n ? { ...t, x: p.x, y: p.y } : t)),
      );
    } else if (drag?.type === "ball") {
      setBall(p);
    } else if (draftPath) {
      setDraftPath((d) => {
        if (!d) return d;
        const last = d.pts[d.pts.length - 1];
        if (Math.hypot(last[0] - p.x, last[1] - p.y) < 7) return d;
        return { ...d, pts: [...d.pts, [p.x, p.y]] };
      });
    }
  };

  const onSvgPointerUp = (e: React.PointerEvent) => {
    svgRef.current?.releasePointerCapture(e.pointerId);
    dragRef.current = null;
    if (draftPath && draftPath.pts.length >= 2) {
      const d = draftPath.pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
      setPaths((ps) => [...ps, { id: nextId(), d, team: draftPath.team }]);
    }
    setDraftPath(null);
  };

  const eraseStroke = (kind: "arrow" | "path", id: string) => {
    pushUndo();
    if (kind === "arrow") setArrows((a) => a.filter((s) => s.id !== id));
    else setPaths((ps) => ps.filter((s) => s.id !== id));
  };

  const applyFormation = (f: string) => {
    pushUndo();
    setFormation(f);
    setTokens(tokensForFormation(f));
  };

  const clearAll = () => {
    pushUndo();
    setArrows([]);
    setPaths([]);
    setPendingArrow(null);
    setDraftPath(null);
  };

  /* ---------------- save / load / export ---------------- */
  const savePlay = async () => {
    if (!playName.trim()) {
      toast.error("Name the play first.");
      return;
    }
    setSaving(true);
    try {
      const items: PlayItems = {
        players: tokens.map((t) => ({ ...t, x: Math.round(t.x), y: Math.round(t.y) })),
        ball: { x: Math.round(ball.x), y: Math.round(ball.y) },
        arrows: arrows.map(({ d, team }) => ({ d, team })),
        paths: paths.map(({ d, team }) => ({ d, team })),
      };
      const res = await fetch("/api/plays", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: playName.trim(), formation, items }),
      });
      const data = (await res.json()) as PlayDTO | { error: string };
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Save failed");
      toast.success(`Play "${data.name}" saved`);
      setPlayName("");
      loadPlays();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const loadPlay = (p: PlayDTO) => {
    pushUndo();
    setFormation(p.formation);
    setTokens(p.items.players.map((t) => ({ ...t })));
    setBall({ ...p.items.ball });
    setArrows(p.items.arrows.map((a) => ({ id: nextId(), d: a.d, team: a.team })));
    setPaths(p.items.paths.map((a) => ({ id: nextId(), d: a.d, team: a.team })));
    setPlayName(p.name);
    toast.success(`Loaded "${p.name}"`);
  };

  const deletePlay = async (id: string) => {
    try {
      const res = await fetch(`/api/plays/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setPlays((ps) => (ps ?? []).filter((p) => p.id !== id));
      toast.success("Play deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const exportPng = async () => {
    const node = boardWrapRef.current;
    if (!node) return;
    setExporting(true);
    try {
      const { toPng } = await import("html-to-image");
      const url = await toPng(node, {
        pixelRatio: 2,
        backgroundColor: TURF,
        cacheBust: true,
      });
      const a = document.createElement("a");
      a.href = url;
      a.download = `pitchlab-play-${(playName || formation).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      a.click();
      toast.success("Board exported as PNG");
    } catch {
      toast.error("Could not export the board.");
    } finally {
      setExporting(false);
    }
  };

  const draftD = draftPath
    ? draftPath.pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")
    : "";

  /* ---------------- render ---------------- */
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight md:text-2xl">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary/[0.09] text-primary">
              <PenTool className="size-5" />
            </span>
            Tactics Board
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Drag the 22, draw runs and passes, save the set piece.
          </p>
        </div>
        <Badge variant="secondary" className="h-7">
          {tokens.length / 2} v {tokens.length / 2}
        </Badge>
      </div>

      {/* toolbar */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <ToggleGroup
            type="single"
            value={tool}
            onValueChange={(v) => {
              if (v) {
                setTool(v as Tool);
                setPendingArrow(null);
                setDraftPath(null);
              }
            }}
            variant="default"
            size="sm"
            aria-label="Board tool"
          >
            <ToggleGroupItem value="move" aria-label="Move tool">
              <MousePointer2 className="size-3.5" />
              <span className="hidden sm:inline">Move</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="arrow" aria-label="Arrow tool">
              <Route className="size-3.5" />
              <span className="hidden sm:inline">Arrow</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="path" aria-label="Run path tool">
              <PenTool className="size-3.5" />
              <span className="hidden sm:inline">Run path</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="erase" aria-label="Erase tool">
              <Eraser className="size-3.5" />
              <span className="hidden sm:inline">Erase</span>
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="flex items-center gap-1.5">
            {(["us", "opp"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setDrawTeam(t)}
                className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                  drawTeam === t ? "border-border bg-white/[0.05]" : "border-transparent text-muted-foreground hover:bg-white/[0.03]"
                }`}
                aria-pressed={drawTeam === t}
              >
                <span className="size-2.5 rounded-full" style={{ background: TEAM[t] }} aria-hidden />
                {t === "us" ? "Us" : "Opp"}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Select value={formation} onValueChange={applyFormation}>
              <SelectTrigger className="h-8 w-[110px] rounded-lg text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(FORMATIONS).map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="text-foreground/90 hover:bg-white/[0.08] hover:text-foreground"
              onClick={undo}
              disabled={!undoStack.length}
            >
              <Undo2 className="size-3.5" />
              Undo
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-danger/90 hover:bg-danger/10 hover:text-danger"
              onClick={clearAll}
              disabled={!arrows.length && !paths.length}
            >
              <Trash2 className="size-3.5" />
              Clear all
            </Button>
            <Button variant="outline" size="sm" onClick={() => void exportPng()} disabled={exporting}>
              {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              Export PNG
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* board */}
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
        <Card>
          <CardContent className="p-3">
            <div
              ref={boardWrapRef}
              className="mx-auto w-full max-w-[calc((100vh_-_320px)*1.544)] overflow-hidden rounded-xl border border-border"
              style={{ backgroundColor: TURF }}
            >
              <svg
                ref={svgRef}
                viewBox={`0 0 ${W} ${H}`}
                className="block h-auto w-full select-none"
                style={{ touchAction: "none" }}
                role="img"
                aria-label="Tactics board pitch"
                onPointerDown={onSvgPointerDown}
                onPointerMove={onSvgPointerMove}
                onPointerUp={onSvgPointerUp}
                onPointerLeave={onSvgPointerUp}
              >
                <defs>
                  <marker
                    id="arrow-head-us"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 9 5 L 0 9 z" fill={TEAM.us} />
                  </marker>
                  <marker
                    id="arrow-head-opp"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 9 5 L 0 9 z" fill={TEAM.opp} />
                  </marker>
                </defs>

                <rect x={0} y={0} width={W} height={H} fill={TURF} />
                <MowStripes />
                <PitchLines />

                {/* run paths */}
                {paths.map((s) => (
                  <path
                    key={s.id}
                    d={s.d}
                    fill="none"
                    stroke={TEAM[s.team]}
                    strokeWidth={2.5}
                    strokeDasharray="7 5"
                    strokeLinecap="round"
                    opacity={0.85}
                    className={tool === "erase" ? "cursor-pointer" : undefined}
                    onPointerDown={(e) => {
                      if (tool === "erase") {
                        e.stopPropagation();
                        eraseStroke("path", s.id);
                      }
                    }}
                  />
                ))}

                {/* arrows */}
                {arrows.map((s) => (
                  <path
                    key={s.id}
                    d={s.d}
                    fill="none"
                    stroke={TEAM[s.team]}
                    strokeWidth={3}
                    strokeLinecap="round"
                    markerEnd={`url(#arrow-head-${s.team})`}
                    opacity={0.9}
                    className={tool === "erase" ? "cursor-pointer" : undefined}
                    onPointerDown={(e) => {
                      if (tool === "erase") {
                        e.stopPropagation();
                        eraseStroke("arrow", s.id);
                      }
                    }}
                  />
                ))}

                {/* pending arrow + draft path previews */}
                {pendingArrow && tool === "arrow" && (
                  <circle
                    cx={pendingArrow.x}
                    cy={pendingArrow.y}
                    r={24}
                    fill="none"
                    stroke={TEAM[pendingArrow.team]}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    opacity={0.8}
                  />
                )}
                {draftD && (
                  <path
                    d={draftD}
                    fill="none"
                    stroke={TEAM[draftPath?.team ?? "us"]}
                    strokeWidth={2.5}
                    strokeDasharray="7 5"
                    strokeLinecap="round"
                    opacity={0.6}
                  />
                )}

                {/* ball */}
                <g
                  className={tool === "move" ? "cursor-grab" : undefined}
                  onPointerDown={(e) => {
                    if (tool === "move") e.stopPropagation();
                  }}
                >
                  <circle cx={ball.x} cy={ball.y} r={9} fill="#F5F7FA" stroke="#05060A" strokeWidth={1.5} />
                  <circle cx={ball.x} cy={ball.y} r={3} fill="#05060A" opacity={0.8} />
                </g>

                {/* player tokens */}
                {tokens.map((t) => (
                  <g
                    key={`${t.team}-${t.n}`}
                    className={tool === "move" ? "cursor-grab" : tool === "arrow" ? "cursor-crosshair" : undefined}
                  >
                    <circle
                      cx={t.x}
                      cy={t.y}
                      r={16}
                      fill={TEAM[t.team]}
                      fillOpacity={t.team === "us" ? 0.95 : 0.92}
                      stroke={t.team === "us" ? "#05060A" : "#05060A"}
                      strokeWidth={1.5}
                    />
                    <text
                      x={t.x}
                      y={t.y + 4}
                      textAnchor="middle"
                      fontSize={13}
                      fontWeight={700}
                      fill={t.team === "us" ? "#05060A" : "#05060A"}
                      fontFamily="inherit"
                      style={{ pointerEvents: "none" }}
                    >
                      {t.n}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground/70">
              Move: drag players and the ball. Arrow: click a player, then their destination.
              Run path: draw freehand. Erase: click an arrow or path.
            </p>
          </CardContent>
        </Card>
      </motion.div>

      {/* save + saved plays */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="grid gap-3 p-4">
            <p className="micro">Save this play</p>
            <div className="grid gap-1.5">
              <Label htmlFor="play-name">Play name</Label>
              <Input
                id="play-name"
                value={playName}
                placeholder="e.g. Near-post corner routine"
                onChange={(e) => setPlayName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void savePlay();
                }}
              />
            </div>
            <Button className="glow-lime w-full" onClick={() => void savePlay()} disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              Save play
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="grid gap-3 p-4">
            <div className="flex items-center justify-between">
              <p className="micro">Saved plays</p>
              {(plays?.length ?? 0) > 0 && (
                <span className="text-[11px] text-muted-foreground">{plays?.length} saved</span>
              )}
            </div>
            {plays === null ? (
              <Skeleton className="h-16" />
            ) : plays.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                No saved plays yet - set up a routine and save it.
              </p>
            ) : (
              <ul className="max-h-72 overflow-y-auto pr-1">
                {plays.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-2 rounded-xl border border-border bg-white/[0.02] px-3 py-2 transition-colors hover:bg-white/[0.04]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {p.formation} · {fmtDate(p.createdAt)}
                      </p>
                    </div>
                    <Button variant="subtle" size="sm" onClick={() => loadPlay(p)}>
                      <FolderOpen className="size-3.5" />
                      Load
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete play ${p.name}`}
                      className="text-muted-foreground hover:text-danger"
                      onClick={() => void deletePlay(p.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
