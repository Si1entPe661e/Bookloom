import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  BaseEdge,
  Handle,
  Position,
  applyNodeChanges,
  type EdgeProps,
  type NodeProps,
  type Node,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  addDiagramEdge,
  addDiagramNode,
  autoLayoutDiagram,
  changeDiagram,
  createDiagram,
  diagramFacts,
  diagramGeometry,
  diagramKinds,
  diagramPng,
  diagramSvg,
  wrapDiagramText,
} from "../core/diagrams";
import { diagramCurrent } from "../core/diagram-current";
import type { Diagram, DiagramEdge } from "../core/diagram-schema";
import type { Project } from "../core/model";
import { fileName } from "../core/model";
import type { ContentPosition } from "../core/media-schema";
import { resolvePosition } from "../core/media";
import { designFor, fontFor } from "../core/templates";
import { saveFile } from "../platform/files";

type BookNode = Node<{ name: string }, "book">;
type BookEdge = Edge<
  { geometry: ReturnType<typeof diagramGeometry>["edges"][number] },
  "book"
>;
function BookGraphNode({ data }: NodeProps<BookNode>) {
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <div className="diagram-node-label">
        {wrapDiagramText(data.name, 9).map((s, i) => (
          <span key={i}>{s}</span>
        ))}
      </div>
      <Handle type="source" position={Position.Right} />
    </>
  );
}
function BookGraphEdge({ id, data, selected }: EdgeProps<BookEdge>) {
  const g = data!.geometry;
  return (
    <>
      <BaseEdge
        id={id}
        path={g.path}
        style={{
          stroke: selected ? "var(--accent-bg-color)" : "var(--diagram-accent)",
          strokeWidth: selected ? 3 : 2,
          strokeDasharray: g.basis ? undefined : "7 5",
        }}
        markerEnd={g.direction !== "none" ? "url(#diagram-arrow)" : undefined}
        markerStart={g.direction === "both" ? "url(#diagram-arrow)" : undefined}
      />
      <foreignObject
        x={g.x - g.width / 2}
        y={g.y - g.height / 2}
        width={g.width}
        height={g.height}
        pointerEvents="none"
      >
        <div className="diagram-edge-label">
          {g.lines.map((s, i) => (
            <span key={i}>{s}</span>
          ))}
        </div>
      </foreignObject>
    </>
  );
}
const nodeTypes = { book: BookGraphNode },
  edgeTypes = { book: BookGraphEdge };
export default function DiagramPanel({
  project: p,
  boundary,
  onChange,
  onEvidence,
  onSaveImage,
}: {
  project: Project;
  boundary: ContentPosition;
  onChange: (fn: (p: Project) => Project) => void;
  onEvidence: (id: string) => void;
  onSaveImage: (
    id: string,
    version: number,
    png: { bytes: Uint8Array; width: number; height: number },
  ) => Promise<void>;
}) {
  const [id, setId] = useState("");
  const [kind, setKind] = useState<Diagram["kind"]>("relationship");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [selectedNode, setSelectedNode] = useState("");
  const [selectedEdge, setSelectedEdge] = useState("");
  const [factId, setFactId] = useState("");
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [edgeFact, setEdgeFact] = useState("");
  const [label, setLabel] = useState("");
  const [direction, setDirection] = useState<DiagramEdge["direction"]>("none");
  const [nodes, setNodes] = useState<BookNode[]>([]);
  const end = resolvePosition(p, boundary)?.ordinal ?? -1;
  // A stored diagram title is also scoped; stale titles and nodes are never shown as current facts.
  const available = p.diagrams.filter(
    (d) => (resolvePosition(p, d.boundary)?.ordinal ?? Infinity) <= end,
  );
  const d = available.find((d) => d.id === id);
  const current = !!d && diagramCurrent(p, d, boundary);
  const facts = useMemo(
    () => diagramFacts(p, d?.boundary || boundary, d?.kind || kind),
    [p, d, boundary.chapterId, boundary.blockId, kind],
  );
  const selectedFact = facts.find((f) => f.id === factId);
  const geom = useMemo(
    () => (d && current ? diagramGeometry(d) : undefined),
    [d, current],
  );
  const liveGeometry = useMemo(() => {
    if (!d || !geom) return undefined;
    return diagramGeometry({
      ...d,
      nodes: d.nodes.map((n) => {
        const local = nodes.find((a) => a.id === n.id);
        return local ? { ...n, x: local.position.x, y: local.position.y } : n;
      }),
    });
  }, [d, geom, nodes]);
  const edges: BookEdge[] =
    liveGeometry?.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: "book",
      data: { geometry: e },
      selected: e.id === selectedEdge,
      ariaLabel: e.label,
    })) || [];
  useEffect(() => {
    if (!available.some((d) => d.id === id)) setId(available[0]?.id || "");
  }, [p.diagrams, end, id]);
  useEffect(() => {
    setNodes(
      (previous) =>
        geom?.nodes.map((n) => ({
          id: n.id,
          type: "book",
          data: { name: n.name },
          ariaLabel: n.name,
          position: { x: n.x, y: n.y },
          style: { width: n.width, height: n.height },
          selected: previous.find((old) => old.id === n.id)?.selected || false,
        })) || [],
    );
    setReviewed(false);
  }, [geom]);
  useEffect(() => {
    setFactId("");
    setName("");
    setSource("");
    setTarget("");
    setEdgeFact("");
    setLabel("");
    setSelectedNode("");
    setSelectedEdge("");
  }, [id]);
  function change(fn: (p: Project) => Project) {
    try {
      onChange(fn);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法保存图。");
    }
  }
  const removeNode = (ids: string[]) =>
    d &&
    change((p) =>
      changeDiagram(p, d.id, (d) => {
        d.nodes = d.nodes.filter((n) => !ids.includes(n.id));
        d.edges = d.edges.filter(
          (e) => !ids.includes(e.source) && !ids.includes(e.target),
        );
      }),
    );
  const node = current
    ? d?.nodes.find((n) => n.id === selectedNode)
    : undefined;
  const edge = current
    ? d?.edges.find((e) => e.id === selectedEdge)
    : undefined;
  const basis = facts.find(
    (f) => f.id === (node?.basis.factId || edge?.basis?.factId),
  );
  const connectionFacts = d?.nodes.length
    ? facts.filter(
        (f) =>
          f.kind === (d.kind === "map" ? "location" : "relationship") &&
          f.evidence.some(
            (e) =>
              e.quote.includes(
                d.nodes.find((n) => n.id === source)?.name || "\0",
              ) &&
              e.quote.includes(
                d.nodes.find((n) => n.id === target)?.name || "\0",
              ),
          ),
      )
    : [];
  const design = designFor(p);
  return (
    <div className="diagram-panel">
      <div className="diagram-toolbar">
        <select
          aria-label="已保存的图"
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">选择图</option>
          {available.map((d, i) => (
            <option key={d.id} value={d.id}>
              {diagramCurrent(p, d, boundary)
                ? d.name
                : `图 ${i + 1} · 正文已修改`}
            </option>
          ))}
        </select>
        <select
          aria-label="新图类型"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="relationship">人物关系图</option>
          <option value="map">地图</option>
        </select>
        <button
          className="secondary-button"
          onClick={() => {
            try {
              let created = "";
              onChange((p) => {
                const r = createDiagram(p, kind, boundary);
                created = r.diagram.id;
                return r.project;
              });
              setId(created);
              setError("");
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          新建图
        </button>
        {d && (
          <button
            className="quiet-button"
            disabled={!current || !d.nodes.length}
            onClick={() => change((p) => autoLayoutDiagram(p, d.id))}
          >
            自动布局
          </button>
        )}
      </div>
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
      {!d ? (
        <div className="analysis-empty">
          <p>新建地图或人物关系图。</p>
          <p className="muted">名称和连线都从已确认的设定里选。</p>
        </div>
      ) : (
        <>
          <div className="diagram-workspace">
            <div
              className="diagram-canvas"
              style={
                {
                  "--diagram-paper": design.paper,
                  "--diagram-ink": design.ink,
                  "--diagram-accent": design.accent,
                  "--diagram-font": fontFor(design.fontFamily),
                } as CSSProperties
              }
            >
              {current ? (
                <ReactFlow<BookNode, BookEdge>
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  nodesConnectable={false}
                  onNodesChange={(changes) => {
                    setNodes((n) => applyNodeChanges(changes, n));
                    for (const c of changes)
                      if (c.type === "select") {
                        if (c.selected) {
                          setSelectedNode(c.id);
                          setSelectedEdge("");
                        } else if (c.id === selectedNode) setSelectedNode("");
                      }
                    const moved = changes.filter(
                      (c) =>
                        c.type === "position" &&
                        c.position &&
                        c.dragging === false &&
                        d.nodes.some(
                          (n) =>
                            n.id === c.id &&
                            (n.x !== c.position!.x || n.y !== c.position!.y),
                        ),
                    );
                    if (moved.length)
                      change((p) =>
                        changeDiagram(p, d.id, (d) => {
                          for (const c of moved)
                            if (c.type === "position" && c.position) {
                              const n = d.nodes.find((n) => n.id === c.id)!;
                              n.x = Math.round(c.position.x);
                              n.y = Math.round(c.position.y);
                            }
                        }),
                      );
                  }}
                  onEdgesChange={(changes) => {
                    for (const c of changes)
                      if (c.type === "select") {
                        if (c.selected) {
                          setSelectedEdge(c.id);
                          setSelectedNode("");
                        } else if (c.id === selectedEdge) setSelectedEdge("");
                      }
                  }}
                  onNodeClick={(_, n) => {
                    setSelectedNode(n.id);
                    setSelectedEdge("");
                  }}
                  onEdgeClick={(_, e) => {
                    setSelectedEdge(e.id);
                    setSelectedNode("");
                  }}
                  onNodesDelete={(nodes) => removeNode(nodes.map((n) => n.id))}
                  onEdgesDelete={(edges) =>
                    change((p) =>
                      changeDiagram(p, d.id, (d) => {
                        d.edges = d.edges.filter(
                          (e) => !edges.some((a) => a.id === e.id),
                        );
                      }),
                    )
                  }
                  fitView
                  fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
                  minZoom={0.15}
                  maxZoom={2}
                  aria-label="图编辑画布"
                >
                  <svg>
                    <defs>
                      <marker
                        id="diagram-arrow"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                      >
                        <path
                          d="M 0 0 L 10 5 L 0 10 z"
                          fill="var(--diagram-accent)"
                        />
                      </marker>
                    </defs>
                  </svg>
                  <Background color={design.accent} gap={28} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              ) : (
                <div className="analysis-empty">
                  <p>图中引用的正文已修改。</p>
                  <button
                    className="secondary-button"
                    onClick={() =>
                      change((p) =>
                        changeDiagram(p, d.id, (d) => {
                          d.nodes = [];
                          d.edges = [];
                          d.name = diagramKinds[d.kind];
                        }),
                      )
                    }
                  >
                    清空旧的原文引用
                  </button>
                </div>
              )}
              {current && !d.nodes.length && (
                <p className="diagram-canvas-empty">添加人物或地点</p>
              )}
            </div>
            <aside className="diagram-inspector">
              <label className="field-label">
                图名
                <input
                  aria-label="图名"
                  disabled={!current}
                  key={d.id + d.version}
                  defaultValue={current ? d.name : "正文已修改"}
                  maxLength={100}
                  onBlur={(e) => {
                    if (
                      current &&
                      e.target.value.trim() &&
                      e.target.value !== d.name
                    )
                      change((p) =>
                        changeDiagram(p, d.id, (d) => {
                          d.name = e.target.value.trim();
                        }),
                      );
                  }}
                />
              </label>
              {d.kind === "map" && (
                <p className="muted">示意图，不代表实际方位</p>
              )}
              <details open>
                <summary>添加{d.kind === "map" ? "地点" : "人物"}</summary>
                <label className="field-label">
                  原文设定
                  <select
                    aria-label="节点原文设定"
                    value={factId}
                    onChange={(e) => {
                      setFactId(e.target.value);
                      setName(
                        facts.find((f) => f.id === e.target.value)?.subject ||
                          "",
                      );
                    }}
                  >
                    <option value="">选择已确认设定</option>
                    {facts.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.subject} · {f.value.slice(0, 32)}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedFact && (
                  <blockquote>
                    {selectedFact.evidence.map((e) => e.quote).join("\n")}
                  </blockquote>
                )}
                <label className="field-label">
                  名称
                  <input
                    aria-label="节点名称"
                    value={name}
                    maxLength={100}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <button
                  className="secondary-button"
                  disabled={!current || !factId || !name.trim()}
                  onClick={() =>
                    change((p) => addDiagramNode(p, d.id, factId, name))
                  }
                >
                  添加节点
                </button>
              </details>
              <details>
                <summary>添加连线</summary>
                <label className="field-label">
                  起点
                  <select
                    aria-label="连线起点"
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value);
                      setEdgeFact("");
                    }}
                  >
                    <option value="">选择节点</option>
                    {current &&
                      d.nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field-label">
                  终点
                  <select
                    aria-label="连线终点"
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      setEdgeFact("");
                    }}
                  >
                    <option value="">选择节点</option>
                    {current &&
                      d.nodes
                        .filter((n) => n.id !== source)
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name}
                          </option>
                        ))}
                  </select>
                </label>
                <label className="field-label">
                  出处
                  <select
                    aria-label="连线出处"
                    value={edgeFact}
                    onChange={(e) => {
                      setEdgeFact(e.target.value);
                      setLabel(
                        connectionFacts
                          .find((f) => f.id === e.target.value)
                          ?.value.slice(0, 160) || "",
                      );
                    }}
                  >
                    <option value="">原文没有写（虚线）</option>
                    {connectionFacts.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.value.slice(0, 60)}
                      </option>
                    ))}
                  </select>
                </label>
                {edgeFact && (
                  <blockquote>
                    {connectionFacts
                      .find((f) => f.id === edgeFact)
                      ?.evidence.map((e) => e.quote)
                      .join("\n")}
                  </blockquote>
                )}
                <label className="field-label">
                  连线文字
                  <input
                    aria-label="连线文字"
                    value={label}
                    maxLength={160}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  方向
                  <select
                    aria-label="连线方向"
                    value={direction}
                    onChange={(e) =>
                      setDirection(e.target.value as typeof direction)
                    }
                  >
                    <option value="none">无方向</option>
                    <option value="forward">起点到终点</option>
                    <option value="both">双向</option>
                  </select>
                </label>
                <button
                  className="secondary-button"
                  disabled={!current || !source || !target || !label.trim()}
                  onClick={() =>
                    change((p) =>
                      addDiagramEdge(p, d.id, {
                        source,
                        target,
                        label,
                        direction,
                        factId: edgeFact || null,
                      }),
                    )
                  }
                >
                  添加连线
                </button>
              </details>
              {(node || edge) && (
                <div className="diagram-selection">
                  <strong>{node?.name || edge?.label}</strong>
                  {basis?.evidence.map((e, i) => (
                    <button
                      className="evidence-quote"
                      key={i}
                      onClick={() => onEvidence(e.blockId)}
                    >
                      “{e.quote}”
                    </button>
                  ))}
                  {edge && !edge.basis && <p className="muted">原文没有写到</p>}
                  <button
                    className="quiet-button"
                    onClick={() =>
                      node
                        ? removeNode([node.id])
                        : change((p) =>
                            changeDiagram(p, d.id, (d) => {
                              d.edges = d.edges.filter(
                                (e) => e.id !== edge!.id,
                              );
                            }),
                          )
                    }
                  >
                    移除{node ? "节点" : "连线"}
                  </button>
                </div>
              )}
              {!facts.length && (
                <p className="muted">
                  请先在原文设定中确认{d.kind === "map" ? "地点" : "人物"}候选。
                </p>
              )}
            </aside>
          </div>
          <footer className="diagram-output">
            <label className="check-label">
              <input
                type="checkbox"
                aria-label="已核对图的名称连线标签和范围"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
                disabled={!current || !d.nodes.length}
              />
              已核对名称、连线、标签和范围
            </label>
            <button
              className="primary-button"
              disabled={!reviewed || busy || !current}
              onClick={async () => {
                setBusy(true);
                try {
                  const png = await diagramPng(p, d);
                  await onSaveImage(d.id, d.version, png);
                  setError("");
                  setReviewed(false);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "出图失败。");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "正在出图…" : "保存并插入正文"}
            </button>
            <button
              className="quiet-button"
              disabled={!reviewed || busy || !current}
              onClick={async () => {
                try {
                  await saveFile(
                    fileName(d.name) + ".svg",
                    new TextEncoder().encode(diagramSvg(p, d)),
                    "svg",
                  );
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              导出 SVG
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
