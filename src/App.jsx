import { useState, useEffect, useMemo, useCallback } from "react";
import {
  TreePine, User, ArrowLeft, Pencil, Trash2, Plus, X,
  Heart, Users, Baby, ChevronUp, MapPin, Calendar, BookOpen
} from "lucide-react";

/* ------------------------------------------------------------------ */
/* Design tokens — "Archive at Night"                                  */
/* ------------------------------------------------------------------ */
const T = {
  ink: "#14231C",        // deep forest-ink background
  panel: "#1C3026",      // raised panel
  panelEdge: "#2C443A",
  parchment: "#F3EBDA",  // card face
  parchmentDim: "#E7DCC4",
  inkText: "#2A2419",    // text on parchment
  cream: "#E9E2D0",      // text on ink
  creamDim: "#A9A490",
  brass: "#C8A24B",
  paternal: "#7FA8C9",   // slate blue
  maternal: "#D08770",   // copper rose
  danger: "#B4564E",
};

const GEN_COLORS = {
  "-3": "#9C8AD6", "-2": "#8AB6D6", "-1": "#7FC4A5",
  "0": "#C8A24B", "1": "#D69A5C", "2": "#C1704F",
  "3": "#A85D68", "4": "#8C6BAE",
};
const genColor = (g) => GEN_COLORS[String(Math.max(-3, Math.min(4, g)))] || T.brass;

const lineageColor = (side) =>
  side === "paternal" ? T.paternal : side === "maternal" ? T.maternal : T.brass;

const fontDisplay = { fontFamily: "'Fraunces', Georgia, serif" };
const fontBody = { fontFamily: "'Karla', system-ui, sans-serif" };
const fontMono = { fontFamily: "'Spline Sans Mono', ui-monospace, monospace" };

/* ------------------------------------------------------------------ */
/* Storage adapter: window.storage → localStorage → in-memory          */
/* ------------------------------------------------------------------ */
const STORAGE_KEY = "family-tree:v1";
let memoryStore = null;

async function storageLoad() {
  // 1. Claude artifact persistent storage
  if (typeof window !== "undefined" && window.storage) {
    try {
      const res = await window.storage.get(STORAGE_KEY);
      if (res && res.value) return { data: JSON.parse(res.value), mode: "artifact" };
      return { data: null, mode: "artifact" };
    } catch {
      return { data: null, mode: "artifact" }; // key doesn't exist yet
    }
  }
  // 2. Browser localStorage (works when you run this in your own Vite app)
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return { data: raw ? JSON.parse(raw) : null, mode: "local" };
  } catch {
    return { data: memoryStore, mode: "memory" };
  }
}

async function storageSave(data, mode) {
  const raw = JSON.stringify(data);
  if (mode === "artifact") {
    try { await window.storage.set(STORAGE_KEY, raw); } catch (e) { console.error("save failed", e); }
    return;
  }
  if (mode === "local") {
    try { window.localStorage.setItem(STORAGE_KEY, raw); return; } catch { /* fall through */ }
  }
  memoryStore = data;
}

/* ------------------------------------------------------------------ */
/* Relationship helpers (flat array, linked by UUID)                   */
/* ------------------------------------------------------------------ */
const byId = (people, id) => people.find((p) => p.id === id) || null;
const childrenOf = (people, id) =>
  people.filter((p) => p.fatherId === id || p.motherId === id);
// Which parent slot a person already occupies, inferred from any existing
// child that already points to them as fatherId or motherId.
const parentSlotOf = (people, id) => {
  if (people.some((p) => p.fatherId === id)) return "father";
  if (people.some((p) => p.motherId === id)) return "mother";
  return null;
};
const siblingsOf = (people, person) =>
  people.filter(
    (p) =>
      p.id !== person.id &&
      ((person.fatherId && p.fatherId === person.fatherId) ||
        (person.motherId && p.motherId === person.motherId))
  );

function directLineageIds(people, rootId) {
  const set = new Set();
  const walk = (id) => {
    const p = byId(people, id);
    if (!p || set.has(p.id)) return;
    set.add(p.id);
    if (p.fatherId) walk(p.fatherId);
    if (p.motherId) walk(p.motherId);
  };
  if (rootId) walk(rootId);
  return set;
}

function genLabel(g) {
  if (g === 0) return "You & siblings";
  if (g === 1) return "Parents";
  if (g === -1) return "Children";
  if (g <= -2) return "Grand".repeat(-g - 1) + "children";
  return "Great-".repeat(g - 2) + "Grandparents";
}

function relationDefaults(relation, anchor) {
  const side = (fallback) =>
    anchor.lineageSide === "root" ? fallback : anchor.lineageSide;
  switch (relation) {
    case "father":
      return { generation: anchor.generation + 1, lineageSide: side("paternal") };
    case "mother":
      return { generation: anchor.generation + 1, lineageSide: side("maternal") };
    case "spouse":
      return { generation: anchor.generation, lineageSide: anchor.lineageSide };
    case "child":
      return { generation: anchor.generation - 1, lineageSide: anchor.lineageSide };
    case "sibling":
      return {
        generation: anchor.generation,
        lineageSide: anchor.lineageSide,
        fatherId: anchor.fatherId,
        motherId: anchor.motherId,
      };
    default:
      return { generation: 0, lineageSide: "root" };
  }
}

/* ------------------------------------------------------------------ */
/* Small UI atoms                                                      */
/* ------------------------------------------------------------------ */
function LineageDot({ side, size = 8 }) {
  return (
    <span
      className="inline-block rounded-full flex-shrink-0"
      style={{ width: size, height: size, background: lineageColor(side) }}
      title={side}
    />
  );
}

function Btn({ children, onClick, tone = "brass", small }) {
  const colors = {
    brass: { bg: T.brass, fg: T.ink },
    ghost: { bg: "transparent", fg: T.cream, border: T.panelEdge },
    danger: { bg: "transparent", fg: T.danger, border: T.danger },
  }[tone];
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-md font-semibold tracking-wide transition-opacity hover:opacity-80 focus:outline-none focus:ring-2 ${
        small ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-sm"
      }`}
      style={{
        ...fontBody,
        background: colors.bg,
        color: colors.fg,
        border: colors.border ? `1px solid ${colors.border}` : "none",
      }}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Person form (used for root setup, add, edit)                        */
/* ------------------------------------------------------------------ */
function PersonForm({ initial, onSubmit, onCancel, submitLabel }) {
  const [form, setForm] = useState({
    name: initial?.name || "",
    age: initial?.age || "",
    dob: initial?.dob || "",
    pob: initial?.pob || "",
    relationshipDescription: initial?.relationshipDescription || "",
  });
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const field = (label, key, props = {}) => (
    <label className="block">
      <span className="block text-xs uppercase tracking-widest mb-1" style={{ ...fontMono, color: T.creamDim }}>
        {label}
      </span>
      <input
        value={form[key]}
        onChange={set(key)}
        {...props}
        className="w-full rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2"
        style={{ ...fontBody, background: T.ink, color: T.cream, border: `1px solid ${T.panelEdge}` }}
      />
    </label>
  );

  return (
    <div className="space-y-4">
      {field("Name — required", "name", { placeholder: "Full name" })}
      <div className="grid grid-cols-2 gap-3">
        {field("Age", "age", { placeholder: "e.g. 62" })}
        {field("Date of birth", "dob", { type: "date" })}
      </div>
      {field("Place of birth", "pob", { placeholder: "City, country" })}
      <label className="block">
        <span className="block text-xs uppercase tracking-widest mb-1" style={{ ...fontMono, color: T.creamDim }}>
          How they're related to you
        </span>
        <textarea
          value={form.relationshipDescription}
          onChange={set("relationshipDescription")}
          rows={3}
          placeholder="e.g. My mother's older brother — taught me to fish."
          className="w-full rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 resize-none"
          style={{ ...fontBody, background: T.ink, color: T.cream, border: `1px solid ${T.panelEdge}` }}
        />
      </label>
      {error && <p className="text-sm" style={{ color: T.danger }}>{error}</p>}
      <div className="flex items-center gap-3 pt-1">
        <Btn
          onClick={() => {
            if (!form.name.trim()) { setError("A name is required."); return; }
            onSubmit(form);
          }}
        >
          {submitLabel}
        </Btn>
        {onCancel && <Btn tone="ghost" onClick={onCancel}>Cancel</Btn>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Modal shell                                                         */
/* ------------------------------------------------------------------ */
function Modal({ title, subtitle, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(10,18,14,0.75)" }}>
      <div className="w-full max-w-md rounded-xl p-6 shadow-2xl" style={{ background: T.panel, border: `1px solid ${T.panelEdge}` }}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-xl" style={{ ...fontDisplay, color: T.cream, fontWeight: 600 }}>{title}</h2>
            {subtitle && <p className="text-xs mt-1" style={{ ...fontMono, color: T.creamDim }}>{subtitle}</p>}
          </div>
          <button onClick={onClose} className="p-1 rounded hover:opacity-70" style={{ color: T.creamDim }} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Node card on the canvas                                             */
/* ------------------------------------------------------------------ */
function PersonCard({ person, major, isRoot, onClick }) {
  const gc = genColor(person.generation);
  return (
    <button
      onClick={onClick}
      className={`text-left rounded-lg transition-transform hover:-translate-y-0.5 focus:outline-none focus:ring-2 ${
        major ? "px-4 py-3" : "px-3 py-2"
      }`}
      style={{
        background: major ? T.parchment : T.parchmentDim,
        borderLeft: `4px solid ${gc}`,
        border: `1px solid ${gc}`,
        borderLeftWidth: 4,
        boxShadow: isRoot ? `0 0 0 3px ${T.brass}55, 0 8px 20px rgba(0,0,0,0.35)` : "0 4px 12px rgba(0,0,0,0.3)",
        minWidth: major ? 168 : 128,
        maxWidth: 210,
      }}
    >
      <div className="flex items-center gap-2">
        <LineageDot side={person.lineageSide} />
        <span
          className="truncate"
          style={{ ...fontDisplay, color: T.inkText, fontSize: major ? 17 : 14, fontWeight: major ? 600 : 500 }}
        >
          {person.name}
        </span>
      </div>
      <div className="mt-0.5" style={{ ...fontMono, fontSize: 10, color: "#6B6353" }}>
        {[person.dob, person.pob].filter(Boolean).join(" · ") || (person.age ? `age ${person.age}` : "—")}
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Tree canvas view                                                    */
/* ------------------------------------------------------------------ */
function TreeCanvas({ people, rootId, onOpen }) {
  const lineage = useMemo(() => directLineageIds(people, rootId), [people, rootId]);
  const gens = useMemo(
    () => [...new Set(people.map((p) => p.generation))].sort((a, b) => b - a),
    [people]
  );

  const sortRow = (arr) =>
    [...arr].sort((a, b) => (lineage.has(b.id) - lineage.has(a.id)) || a.name.localeCompare(b.name));

  return (
    <div className="relative">
      {/* central spine where the two sides converge */}
      <div
        className="absolute left-1/2 top-0 bottom-0 w-px pointer-events-none"
        style={{ background: `linear-gradient(${T.paternal}44, ${T.brass}, ${T.maternal}44)` }}
        aria-hidden
      />
      {/* side legend */}
      <div className="flex justify-between mb-6 px-1">
        <span className="flex items-center gap-2 text-xs uppercase tracking-widest" style={{ ...fontMono, color: T.paternal }}>
          <LineageDot side="paternal" /> Paternal side
        </span>
        <span className="flex items-center gap-2 text-xs uppercase tracking-widest" style={{ ...fontMono, color: T.maternal }}>
          Maternal side <LineageDot side="maternal" />
        </span>
      </div>

      <div className="space-y-10">
        {gens.map((g) => {
          const row = people.filter((p) => p.generation === g);
          const paternal = sortRow(row.filter((p) => p.lineageSide === "paternal"));
          const maternal = sortRow(row.filter((p) => p.lineageSide === "maternal"));
          const center = sortRow(row.filter((p) => p.lineageSide === "root"));
          return (
            <section key={g} className="relative">
              <div className="flex items-center gap-3 mb-3">
                <span
                  className="text-xs uppercase tracking-widest px-2 py-0.5 rounded"
                  style={{ ...fontMono, color: T.ink, background: genColor(g) }}
                >
                  Gen {g >= 0 ? `+${g}` : g}
                </span>
                <span className="text-sm" style={{ ...fontDisplay, color: T.creamDim, fontStyle: "italic" }}>
                  {genLabel(g)}
                </span>
                <span className="flex-1 h-px" style={{ background: T.panelEdge }} />
              </div>
              <div className="flex items-stretch gap-4">
                <div className="flex-1 flex flex-wrap justify-end content-start gap-3">
                  {paternal.map((p) => (
                    <PersonCard key={p.id} person={p} major={lineage.has(p.id)} isRoot={p.id === rootId} onClick={() => onOpen(p.id)} />
                  ))}
                </div>
                {center.length > 0 && (
                  <div className="flex flex-wrap justify-center content-start gap-3">
                    {center.map((p) => (
                      <PersonCard key={p.id} person={p} major={lineage.has(p.id) || p.id === rootId} isRoot={p.id === rootId} onClick={() => onOpen(p.id)} />
                    ))}
                  </div>
                )}
                <div className="flex-1 flex flex-wrap justify-start content-start gap-3">
                  {maternal.map((p) => (
                    <PersonCard key={p.id} person={p} major={lineage.has(p.id)} isRoot={p.id === rootId} onClick={() => onOpen(p.id)} />
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <p className="mt-10 text-center text-xs" style={{ ...fontMono, color: T.creamDim }}>
        Click any card to open a profile — add parents, spouses, siblings & children from there.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile view                                                        */
/* ------------------------------------------------------------------ */
function LinkChip({ person, label, onOpen }) {
  return (
    <button
      onClick={() => onOpen(person.id)}
      className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:opacity-80 transition-opacity focus:outline-none focus:ring-2"
      style={{ ...fontBody, background: T.ink, color: T.cream, border: `1px solid ${genColor(person.generation)}` }}
    >
      <LineageDot side={person.lineageSide} />
      <span className="truncate">{person.name}</span>
      <span className="text-xs" style={{ ...fontMono, color: T.creamDim }}>{label}</span>
    </button>
  );
}

function ProfileView({ people, rootId, person, onOpen, onBack, onEdit, onDelete, onAddRelation }) {
  const father = byId(people, person.fatherId);
  const mother = byId(people, person.motherId);
  const spouse = byId(people, person.spouseId);
  const kids = childrenOf(people, person.id);
  const sibs = siblingsOf(people, person);
  const isRoot = person.id === rootId;
  const gc = genColor(person.generation);

  const section = (icon, title, chips, emptyText) => (
    <div>
      <h3 className="flex items-center gap-2 text-xs uppercase tracking-widest mb-2" style={{ ...fontMono, color: T.creamDim }}>
        {icon} {title}
      </h3>
      {chips.length ? (
        <div className="flex flex-wrap gap-2">{chips}</div>
      ) : (
        <p className="text-sm italic" style={{ ...fontDisplay, color: T.creamDim }}>{emptyText}</p>
      )}
    </div>
  );

  return (
    <div className="max-w-2xl mx-auto">
      <Btn tone="ghost" small onClick={onBack}><ArrowLeft size={14} /> Back to tree canvas</Btn>

      {/* Header */}
      <header className="mt-5 rounded-xl p-6" style={{ background: T.parchment, borderTop: `6px solid ${gc}` }}>
        <div className="flex items-center gap-2 text-xs uppercase tracking-widest mb-2" style={{ ...fontMono, color: "#6B6353" }}>
          <LineageDot side={person.lineageSide} />
          {person.lineageSide} · generation {person.generation >= 0 ? `+${person.generation}` : person.generation}
          {isRoot && <span className="px-2 py-0.5 rounded" style={{ background: T.brass, color: T.ink }}>root · you</span>}
        </div>
        <h1 style={{ ...fontDisplay, color: T.inkText, fontSize: 34, fontWeight: 650, lineHeight: 1.1 }}>{person.name}</h1>
        <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm" style={{ ...fontBody, color: "#4C4536" }}>
          {person.age && <span className="flex items-center gap-1.5"><User size={14} /> Age {person.age}</span>}
          {person.dob && <span className="flex items-center gap-1.5"><Calendar size={14} /> {person.dob}</span>}
          {person.pob && <span className="flex items-center gap-1.5"><MapPin size={14} /> {person.pob}</span>}
        </div>
      </header>

      {/* The "why" section */}
      <div className="mt-4 rounded-xl p-5" style={{ background: T.panel, border: `1px solid ${T.panelEdge}` }}>
        <h2 className="flex items-center gap-2 text-xs uppercase tracking-widest mb-2" style={{ ...fontMono, color: T.brass }}>
          <BookOpen size={14} /> How they're related to you
        </h2>
        <p className="text-lg leading-relaxed" style={{ ...fontDisplay, color: T.cream, fontStyle: "italic" }}>
          {person.relationshipDescription || (isRoot ? "This is your own record — the trunk of the tree." : "No note yet. Edit this profile to add the story.")}
        </p>
      </div>

      {/* Family links */}
      <div className="mt-4 rounded-xl p-5 space-y-5" style={{ background: T.panel, border: `1px solid ${T.panelEdge}` }}>
        {section(<Heart size={13} />, "Spouse",
          spouse ? [<LinkChip key={spouse.id} person={spouse} label="spouse" onOpen={onOpen} />] : [],
          "No spouse recorded.")}
        {section(<ChevronUp size={13} />, "Parents",
          [father && <LinkChip key={father.id} person={father} label="father" onOpen={onOpen} />,
           mother && <LinkChip key={mother.id} person={mother} label="mother" onOpen={onOpen} />].filter(Boolean),
          "No parents recorded.")}
        {section(<Baby size={13} />, "Children",
          kids.map((k) => <LinkChip key={k.id} person={k} label="child" onOpen={onOpen} />),
          "No children recorded.")}
        {section(<Users size={13} />, "Siblings",
          sibs.map((s) => <LinkChip key={s.id} person={s} label="sibling" onOpen={onOpen} />),
          "No siblings recorded.")}
      </div>

      {/* Grow the branch */}
      <div className="mt-4 rounded-xl p-5" style={{ background: T.panel, border: `1px dashed ${T.panelEdge}` }}>
        <h3 className="text-xs uppercase tracking-widest mb-3" style={{ ...fontMono, color: T.creamDim }}>Grow this branch</h3>
        <div className="flex flex-wrap gap-2">
          {!father && <Btn small tone="ghost" onClick={() => onAddRelation("father", person.id)}><Plus size={13} /> Father</Btn>}
          {!mother && <Btn small tone="ghost" onClick={() => onAddRelation("mother", person.id)}><Plus size={13} /> Mother</Btn>}
          {!spouse && <Btn small tone="ghost" onClick={() => onAddRelation("spouse", person.id)}><Plus size={13} /> Spouse</Btn>}
          <Btn small tone="ghost" onClick={() => onAddRelation("child", person.id)}><Plus size={13} /> Child</Btn>
          {(person.fatherId || person.motherId) && (
            <Btn small tone="ghost" onClick={() => onAddRelation("sibling", person.id)}><Plus size={13} /> Sibling</Btn>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <Btn small onClick={onEdit}><Pencil size={13} /> Edit profile</Btn>
        {!isRoot && <Btn small tone="danger" onClick={onDelete}><Trash2 size={13} /> Remove person</Btn>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Root app                                                            */
/* ------------------------------------------------------------------ */
export default function FamilyTreeApp() {
  const [people, setPeople] = useState([]);
  const [rootId, setRootId] = useState(null);
  const [mode, setMode] = useState(null); // storage mode
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState({ type: "tree" });
  const [modal, setModal] = useState(null); // {kind:'add', relation, anchorId} | {kind:'edit', id}
  const [confirmDelete, setConfirmDelete] = useState(null);

  /* load once */
  useEffect(() => {
    (async () => {
      const { data, mode } = await storageLoad();
      if (data) { setPeople(data.people || []); setRootId(data.rootId || null); }
      setMode(mode);
      setLoaded(true);
    })();
  }, []);

  /* persist every mutation immediately */
  const commit = useCallback((nextPeople, nextRootId) => {
    setPeople(nextPeople);
    setRootId(nextRootId);
    storageSave({ people: nextPeople, rootId: nextRootId }, mode);
  }, [mode]);

  const createRoot = (form) => {
    const root = {
      id: crypto.randomUUID(), ...form,
      relationshipDescription: form.relationshipDescription || "This is me.",
      spouseId: null, fatherId: null, motherId: null,
      lineageSide: "root", generation: 0,
    };
    commit([root], root.id);
  };

  const addRelative = (form) => {
    const anchor = byId(people, modal.anchorId);
    if (!anchor) return;
    const defaults = relationDefaults(modal.relation, anchor);
    const person = {
      id: crypto.randomUUID(), ...form,
      spouseId: null, fatherId: null, motherId: null,
      ...defaults,
    };
    let next = [...people, person];
    const patch = (id, fn) => { next = next.map((p) => (p.id === id ? fn({ ...p }) : p)); };

    if (modal.relation === "father") patch(anchor.id, (p) => ({ ...p, fatherId: person.id }));
    if (modal.relation === "mother") patch(anchor.id, (p) => ({ ...p, motherId: person.id }));
    if (modal.relation === "spouse") {
      patch(anchor.id, (p) => ({ ...p, spouseId: person.id }));
      patch(person.id, (p) => ({ ...p, spouseId: anchor.id }));
      // back-fill the new spouse as the other parent on anchor's existing children
      childrenOf(people, anchor.id).forEach((kid) => {
        patch(kid.id, (p) => {
          if (p.fatherId === anchor.id && !p.motherId) return { ...p, motherId: person.id };
          if (p.motherId === anchor.id && !p.fatherId) return { ...p, fatherId: person.id };
          return p;
        });
      });
    }
    if (modal.relation === "child") {
      // anchor fills one parent slot; the co-parent (spouse, or whoever
      // already shares a child with anchor — father/mother aren't always
      // explicitly linked as spouses) auto-fills the other. Which slot
      // anchor takes must match whatever slot they already occupy for
      // other children (e.g. via root), or siblings won't line up.
      const spouse = byId(people, anchor.spouseId);
      let anchorSlot = parentSlotOf(people, anchor.id);
      if (!anchorSlot && spouse) {
        const spouseSlot = parentSlotOf(people, spouse.id);
        if (spouseSlot === "father") anchorSlot = "mother";
        else if (spouseSlot === "mother") anchorSlot = "father";
      }
      if (!anchorSlot) anchorSlot = "father";

      let coParentId = spouse ? spouse.id : null;
      if (!coParentId) {
        const existingKid = childrenOf(people, anchor.id)[0];
        if (existingKid) {
          coParentId = existingKid.fatherId === anchor.id ? existingKid.motherId : existingKid.fatherId;
        }
      }

      patch(person.id, (p) => ({
        ...p,
        fatherId: anchorSlot === "father" ? anchor.id : coParentId,
        motherId: anchorSlot === "mother" ? anchor.id : coParentId,
      }));
    }
    commit(next, rootId);
    setModal(null);
    setView({ type: "profile", id: person.id });
  };

  const editPerson = (form) => {
    const next = people.map((p) => (p.id === modal.id ? { ...p, ...form } : p));
    commit(next, rootId);
    setModal(null);
  };

  const deletePerson = (id) => {
    let next = people.filter((p) => p.id !== id).map((p) => ({
      ...p,
      spouseId: p.spouseId === id ? null : p.spouseId,
      fatherId: p.fatherId === id ? null : p.fatherId,
      motherId: p.motherId === id ? null : p.motherId,
    }));
    commit(next, rootId);
    setConfirmDelete(null);
    setView({ type: "tree" });
  };

  /* ------------------------------------------------------------ */
  if (!loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: T.ink }}>
        <p style={{ ...fontMono, color: T.creamDim }}>Opening the family archive…</p>
      </div>
    );
  }

  const relationTitles = {
    father: "Add a father", mother: "Add a mother", spouse: "Add a spouse",
    child: "Add a child", sibling: "Add a sibling",
  };

  return (
    <div className="min-h-screen" style={{ background: T.ink, ...fontBody }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400..700;1,9..144,400..700&family=Karla:wght@400;600&family=Spline+Sans+Mono:wght@400;500&display=swap');
        @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
      `}</style>

      {/* Top bar */}
      <header className="sticky top-0 z-40 px-4 sm:px-8 py-3 flex items-center justify-between"
        style={{ background: `${T.ink}F0`, borderBottom: `1px solid ${T.panelEdge}`, backdropFilter: "blur(6px)" }}>
        <button onClick={() => setView({ type: "tree" })} className="flex items-center gap-2.5 focus:outline-none">
          <TreePine size={20} style={{ color: T.brass }} />
          <span style={{ ...fontDisplay, color: T.cream, fontSize: 19, fontWeight: 600 }}>The Family Ledger</span>
        </button>
        <span className="text-xs hidden sm:block" style={{ ...fontMono, color: T.creamDim }}>
          {people.length} {people.length === 1 ? "person" : "people"} · saved {mode === "memory" ? "this session only" : "automatically"}
        </span>
      </header>

      {mode === "memory" && (
        <div className="px-4 sm:px-8 py-2 text-xs" style={{ ...fontMono, background: "#3A2C20", color: "#E0B36A" }}>
          Persistent storage isn't available here — your tree will last for this session only.
        </div>
      )}

      <main className="px-4 sm:px-8 py-8">
        {/* First run: create root profile */}
        {people.length === 0 ? (
          <div className="max-w-md mx-auto rounded-xl p-6 mt-8" style={{ background: T.panel, border: `1px solid ${T.panelEdge}` }}>
            <h1 className="mb-1" style={{ ...fontDisplay, color: T.cream, fontSize: 26, fontWeight: 650 }}>
              Every tree starts with a trunk.
            </h1>
            <p className="text-sm mb-5" style={{ color: T.creamDim }}>
              Create your own profile first — every relative will be linked back to you.
            </p>
            <PersonForm submitLabel="Plant the tree" onSubmit={createRoot} />
          </div>
        ) : view.type === "tree" ? (
          <TreeCanvas people={people} rootId={rootId} onOpen={(id) => setView({ type: "profile", id })} />
        ) : (
          (() => {
            const person = byId(people, view.id);
            if (!person) { setView({ type: "tree" }); return null; }
            return (
              <ProfileView
                people={people} rootId={rootId} person={person}
                onOpen={(id) => setView({ type: "profile", id })}
                onBack={() => setView({ type: "tree" })}
                onEdit={() => setModal({ kind: "edit", id: person.id })}
                onDelete={() => setConfirmDelete(person.id)}
                onAddRelation={(relation, anchorId) => setModal({ kind: "add", relation, anchorId })}
              />
            );
          })()
        )}
      </main>

      {/* Add modal */}
      {modal?.kind === "add" && (() => {
        const anchor = byId(people, modal.anchorId);
        const d = anchor ? relationDefaults(modal.relation, anchor) : {};
        return (
          <Modal
            title={relationTitles[modal.relation]}
            subtitle={anchor ? `for ${anchor.name} · will join gen ${d.generation >= 0 ? "+" + d.generation : d.generation}, ${d.lineageSide} side` : ""}
            onClose={() => setModal(null)}
          >
            <PersonForm submitLabel="Add to tree" onSubmit={addRelative} onCancel={() => setModal(null)} />
          </Modal>
        );
      })()}

      {/* Edit modal */}
      {modal?.kind === "edit" && (
        <Modal title="Edit profile" onClose={() => setModal(null)}>
          <PersonForm initial={byId(people, modal.id)} submitLabel="Save changes" onSubmit={editPerson} onCancel={() => setModal(null)} />
        </Modal>
      )}

      {/* Delete confirm */}
      {confirmDelete && (
        <Modal title="Remove this person?" onClose={() => setConfirmDelete(null)}>
          <p className="text-sm mb-4" style={{ color: T.creamDim }}>
            {byId(people, confirmDelete)?.name} will be removed from the tree. Links from relatives will be cleared, but no one else is deleted.
          </p>
          <div className="flex gap-3">
            <Btn tone="danger" onClick={() => deletePerson(confirmDelete)}><Trash2 size={14} /> Remove</Btn>
            <Btn tone="ghost" onClick={() => setConfirmDelete(null)}>Keep</Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
