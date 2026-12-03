import { cartonStyles, indexItemMaster, isPhysicalStock, itemKey } from "./domain/itemMaster";
import { packCartons, storageBinSize } from "./domain/cartons";
import { InventoryExplorer, PhotoEditor, ProductPhoto, LocationPicker } from "./app/InventoryExplorer";
import { searchRecords } from "./domain/search";
import { NumberInput } from "./app/NumberInput";
import { squareFeet, feet, meters, formatFeet } from "./domain/units";
import { DraftList } from "./app/DraftList";
import { AutomationPanel } from "./app/AutomationPanel";
import type { SimulationUpdate } from "./app/AutomationPanel";
import { ShipmentDemo } from "./app/ShipmentDemo";
import { demoShipment } from "./domain/demoShipment";
import { hasParcelDemo } from "./domain/automation";
import type { DesignDraft, DraftInput } from "./domain/drafts";
import { LocalProfiles } from "./app/LocalProfiles";
import { exportWarehouse, importWarehouse } from "./app/warehouseTransfer";
import { Landing } from "./app/Landing";
import { Brand, Icon } from "./app/ui";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  NavLink,
  Navigate,
  Outlet,
  useNavigate,
  useParams,
  useSearchParams,
  useLocation,
} from "react-router-dom";
import { api, useSession, returnToPath } from "./app/service";
import type { User } from "./app/service";
import {
  arrangeTemplate,
  updateTemplate,
  defaultConfig,
  templates,
  generateLayout,
  layoutCapacity,
  zones,
  kinds,
  allowedStatuses,
  showcaseWarehouse,
} from "./domain/warehouse";
import type {
  Warehouse,
  WarehouseConfig,
  OperationalRecord,
  Location,
  Zone,
} from "./domain/warehouse";
import type { ViewMode } from "./scene/WarehouseScene";
import { DesignEditor } from "./app/DesignEditor";
import { FloorPlan, LayoutPlacement } from "./app/FloorPlan";
import {
  CsvImport,
  PackagingEditor,
  LocationMappings,
  CapacityDialog,
  OperationsOverview,
  ArchivedWarehouses,
  OperationDialog,
  Modal,
} from "./app/WarehouseWorkflows";
import { exportCsv } from "./domain/csv";
import { availableOperations } from "./domain/operations";
import type { Operation } from "./domain/operations";
import { operationalSummary } from "./domain/summary";
const isDesktop = /\bElectron\//.test(navigator.userAgent);
const Scene = lazy(() => import("./scene/WarehouseScene"));
const warehouseViews = [
  ["orbit", "Overview"], ["plan", "Top view"], ["side", "Side view"], ["walk", "Walk"],
] as const satisfies readonly (readonly [ViewMode, string])[];
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong.";
const SceneView = memo(function SceneView(props: React.ComponentProps<typeof Scene>) {
  if (props.compact)
    return <FloorPlan config={props.config} records={props.records} />;
  return (
    <Suspense
      fallback={<div className="loading-scene">Preparing your warehouse…</div>}
    >
      <Scene {...props} />
    </Suspense>
  );
});
function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="notice" role="alert">
      {children}
    </div>
  );
}
function Protected() {
  const { user, ready, initializationError, initialize } = useSession();
  const location = useLocation();
  if (!ready) return <div className="full-loading">Opening workspace…</div>;
  if (initializationError)
    return (
      <div className="page">
        <Notice>{initializationError}</Notice>
        <button className="button" onClick={() => void initialize()}>
          Retry connection
        </button>
      </div>
    );
  if (!user && isDesktop) return <div className="page"><Notice>Could not open the local profile.</Notice>
    <button className="button" onClick={() => void initialize()}>Retry connection</button></div>;
  return user ? (
    <Shell />
  ) : (
    <Navigate
      to={
        "/auth?next=" + encodeURIComponent(location.pathname + location.search)
      }
      replace
    />
  );
}
function Shell() {
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [logoutError, setLogoutError] = useState(""),
    [loggingOut, setLoggingOut] = useState(false);
  const { user, logout } = useSession(),
    navigate = useNavigate();
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">
          <span className="workspace-icon">{user?.workspace.charAt(0)}</span>
          <div>
            <strong>{user?.workspace}</strong>
            <small>{isDesktop ? "Local profile" : "Workspace"}</small>
          </div>
        </div>
        <nav aria-label="Workspace">
          <NavLink to="/app" end>
            <Icon name="grid" />
            Warehouses
          </NavLink>
          <NavLink to="/app/activity">
            <Icon name="activity" />
            Activity
          </NavLink>
          <NavLink to="/app/connections">
            <Icon name="link" />
            Connections
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <button
            className="profile"
            disabled={loggingOut}
            onClick={async () => {
              if (isDesktop) {
                setProfilesOpen(true);
                return;
              }
              setLoggingOut(true);
              setLogoutError("");
              try {
                await logout();
                navigate("/");
              } catch (error) {
                setLogoutError(errorText(error));
              } finally {
                setLoggingOut(false);
              }
            }}
          >
            <span className="avatar">{user?.name.charAt(0)}</span>
            <span>
              <strong>{user?.name}</strong>
              <small>{isDesktop ? "Manage profiles" : "Sign out ↗"}</small>
            </span>
          </button>
          {logoutError && (
            <p className="notice" role="alert">
              {logoutError}
            </p>
          )}
        </div>
      </aside>
      <main className="workspace-main">
        <Outlet />
      </main>
      {profilesOpen && <LocalProfiles onClose={() => setProfilesOpen(false)} />}
    </div>
  );
}
function Auth() {
  const [params] = useSearchParams(),
    register = params.get("mode") === "register";
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const navigate = useNavigate(),
    setUser = useSession((s) => s.setUser),
    user = useSession((s) => s.user);
  const nextPath = returnToPath(params.get("next"));
  if (user) return <Navigate to={nextPath} replace />;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await api<{ user: User }>(
        "/auth/" + (register ? "register" : "login"),
        "POST",
        data,
      );
      setUser(result.user);
      navigate(nextPath);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <div className="auth-art">
        <Brand />
        <div>
          <span className="eyebrow">A CLEARER VIEW OF OPERATIONS</span>
          <h1>
            Make space
            <br />
            for clarity.
          </h1>
          <p>
            Your warehouse, its locations, and the information that makes it
            work.
          </p>
        </div>
        <span>CSCS / WAREHOUSE TWIN</span>
      </div>
      <div className="auth-form">
        <Link className="back-link" to="/">
          ← Back to website
        </Link>
        <div>
          <span className="eyebrow">YOUR WORKSPACE</span>
          <h2>{register ? "Start with your warehouse." : "Welcome back."}</h2>
          <p>
            {register
              ? "Create an account to map and save your operation."
              : "Sign in to your warehouse workspace."}
          </p>
          <form onSubmit={submit}>
            {register && (
              <>
                <label>
                  Your name
                  <input
                    name="name"
                    required
                    minLength={2}
                    autoComplete="name"
                  />
                </label>
                <label>
                  Workspace name
                  <input
                    name="workspace"
                    required
                    minLength={2}
                    placeholder="e.g. Atlanta Operations"
                  />
                </label>
              </>
            )}
            <label>
              Email
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete={register ? "new-password" : "current-password"}
              />
              <small>At least 10 characters.</small>
            </label>
            {error && <Notice>{error}</Notice>}
            <button className="button" disabled={busy}>
              {busy
                ? "Please wait…"
                : register
                  ? "Create workspace"
                  : "Sign in"}
              <Icon name="arrow" />
            </button>
          </form>
          <p className="auth-switch">
            {register ? "Already have an account?" : "New here?"}{" "}
            <Link to={register ? "/auth" : "/auth?mode=register"}>
              {register ? "Sign in" : "Create a workspace"}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
function Dashboard() {
  const { warehouses, refresh, user } = useSession(),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [exportingId, setExportingId] = useState(""),
    [exportStatus, setExportStatus] = useState(""),
    [loading, setLoading] = useState(true),
    navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    refresh()
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  async function createExample() {
    setBusy(true);
    try {
      const { warehouse } = await api<{ warehouse: Warehouse }>(
        "/warehouses",
        "POST",
        { example: true },
      );
      await refresh();
      navigate("/app/warehouses/" + warehouse.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function importFile(file: File) {
    setBusy(true);
    setError("");
    try {
      const warehouse = await importWarehouse(file);
      await refresh();
      navigate("/app/warehouses/" + warehouse.id);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  async function exportFile(warehouse: Warehouse) {
    setExportingId(warehouse.id);
    setError("");
    setExportStatus("");
    try {
      if (await exportWarehouse(warehouse) === "saved")
        setExportStatus(warehouse.config.name + " exported. Share the saved file to import it on Mac or Windows.");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setExportingId("");
    }
  }
  const items = warehouses.filter((w) =>
    (w.config.name + " " + w.config.site)
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const capacity = warehouses.reduce(
    (sum, w) => sum + layoutCapacity(w.config),
    0,
  );
  return (
    <div className="page">
      <div className="page-top">
        <span className="breadcrumb">{user?.workspace} / Overview</span>
      </div>
      <header className="page-heading">
        <div>
          <h1>Warehouses</h1>
          <p>Open a warehouse to edit its layout, inspect stock, or import CSCS data.</p>
        </div>
        <div className="actions">
          {isDesktop && <>
            <input ref={fileInput} type="file" hidden accept=".cscswarehouse" aria-label="Warehouse file"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importFile(file);
              }} />
            <button className="button secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
              Import warehouse file
            </button>
          </>}
          <Link className="button" to="/app/new"><Icon name="plus" /> Map new warehouse</Link>
        </div>
      </header>
      {error && <Notice>{error}</Notice>}
      {exportStatus && <p className="subtle" role="status">{exportStatus}</p>}
      <div className="metrics">
        <div>
          <span>Mapped warehouses</span>
          <strong>{warehouses.length.toString().padStart(2, "0")}</strong>
          <small>In your workspace</small>
        </div>
        <div>
          <span>Storage locations</span>
          <strong>{capacity.toLocaleString()}</strong>
          <small>Generated from your layouts</small>
        </div>
        <div>
          <span>Operational records</span>
          <strong>
            {warehouses.reduce((s, w) => s + w.records.length, 0)}
          </strong>
          <small>Manual and labeled example data</small>
        </div>
        <div className="metric-feature">
          <Icon />
          <strong>Built for your floor.</strong>
          <p>
            Map the structure. Add the context.
            <br />
            Explore the whole operation.
          </p>
        </div>
      </div>
      <div className="list-heading">
        <h2>
          Your spaces <span>{items.length}</span>
        </h2>
        <input
          className="search"
          aria-label="Search warehouses"
          placeholder="Search warehouses…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {loading ? (
        <div className="empty-state">Loading warehouses…</div>
      ) : !warehouses.length ? (
        <div className="empty-state">
          <span className="empty-icon">
            <Icon />
          </span>
          <h2>Your first warehouse starts here.</h2>
          <p>
            Choose your layout and configure each section.
            <br />
            We’ll assemble a spatial workspace around it.
          </p>
          <Link className="button" to="/app/new">
            Map new warehouse <Icon name="arrow" />
          </Link>
          <button
            className="text-button"
            onClick={createExample}
            disabled={busy}
          >
            {busy
              ? "Creating example…"
              : "Or start with a labeled example warehouse →"}
          </button>
        </div>
      ) : (
        <div className="warehouse-grid">
          {items.map((w) => (
            <article className="warehouse-card" key={w.id}>
            <Link
              to={"/app/warehouses/" + w.id}
              className="warehouse-card-link"
            >
              <div className="warehouse-thumb">
                <SceneView config={w.config} records={w.records} compact />
                <span className="pill">
                  {w.records.some((r) => r.source === "Example")
                    ? "Contains example data"
                    : "Manual records"}
                </span>
              </div>
              <div className="warehouse-card-copy">
                <div>
                  <h3>{w.config.name}</h3>
                  <p>{w.config.site || "Site not specified"}</p>
                </div>
                <Icon name="arrow" />
                <div className="card-meta">
                  <span>
                    {formatFeet(w.config.width)} × {formatFeet(w.config.depth)}{" "}
                    ft
                  </span>
                  <span>{layoutCapacity(w.config)} locations</span>
                  <span>
                    {templates.find((t) => t.id === w.config.template)?.name}
                  </span>
                </div>
              </div>
            </Link>
            {isDesktop && <div className="warehouse-card-actions">
              <button className="button secondary small" disabled={!!exportingId}
                aria-label={"Export " + w.config.name}
                onClick={() => void exportFile(w)}>
                {exportingId === w.id ? "Exporting…" : "Export"}
              </button>
            </div>}
            </article>
          ))}
        </div>
      )}
      {!!warehouses.length && (
        <button className="text-button" disabled={busy} onClick={createExample}>
          Add an example warehouse for exploration →
        </button>
      )}
      <DraftList />
      <ArchivedWarehouses onRestored={refresh} />
    </div>
  );
}
const numericFields: Record<
  number,
  {
    key: keyof WarehouseConfig;
    label: string;
    min: number;
    max?: number;
    step?: number;
  }[]
> = {
  0: [
    { key: "width", label: "Building width (ft)", min: 1 },
    { key: "depth", label: "Building length (ft)", min: 1 },
    { key: "inboundDoors", label: "Doors for arriving trucks", min: 1 },
    { key: "stagingLanes", label: "Waiting areas for boxes", min: 1 },
    {
      key: "qualityStations",
      label: "Quality inspection stations",
      min: 0,
    },
    { key: "returnsLanes", label: "Returns lanes", min: 0 },
    {
      key: "ceilingHeight",
      label: "Roof height (ft)",
      min: 6,
      step: 0.1,
    },
    { key: "yardDepth", label: "Truck yard depth (ft)", min: 3 },
  ],
  1: [
    { key: "aisles", label: "Number of aisles", min: 1 },
    { key: "bays", label: "Shelf sections along each aisle", min: 1 },
    { key: "levels", label: "Shelves stacked high", min: 1 },
    { key: "bins", label: "Spaces on each shelf", min: 1 },
    {
      key: "aisleWidth",
      label: "Walking space between shelves (ft)",
      min: 2.4,
      step: 0.1,
    },
  ],
  2: [
    { key: "packStations", label: "Packing tables", min: 1 },
    { key: "outboundDoors", label: "Doors for leaving trucks", min: 1 },
  ],
};
function Builder() {
  const [draftParams, setDraftParams] = useSearchParams();
  const draftQuery = draftParams.get("draft");
  const draftMounted = useRef(true);
  useEffect(() => {
    draftMounted.current = true;
    return () => {
      draftMounted.current = false;
    };
  }, []);
  const draftRef = useRef<DesignDraft | null>(null),
    draftQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [draftContext, setDraftContext] = useState<DraftInput["context"]>(),
    [draftStatus, setDraftStatus] = useState("");

  const [designOpen, setDesignOpen] = useState(draftParams.get("studio") === "1");
  const [autoArrange, setAutoArrange] = useState(true);
  const [undoConfig, setUndoConfig] = useState<WarehouseConfig | null>(null);
  const [builderMode, setBuilderMode] = useState<ViewMode>("orbit");
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const { id } = useParams(),
    navigate = useNavigate(),
    refresh = useSession((s) => s.refresh);
  const [config, setConfig] = useState<WarehouseConfig>({ ...defaultConfig }),
    [step, setStep] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [existing, setExisting] = useState<Warehouse | null>(null);
  const [metadata, setMetadata] = useState({ name: defaultConfig.name, site: defaultConfig.site });
  const warehouseConfig = { ...config, ...metadata };
  function restoreConfig(next: WarehouseConfig) {
    setConfig(next);
    setMetadata({ name: next.name, site: next.site });
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        if (id) {
          const r = await api<{ warehouse: Warehouse }>("/warehouses/" + id);
          if (cancelled) return;
          setExisting(r.warehouse);
          if (!draftQuery) restoreConfig(r.warehouse.config);
        }
        if (draftQuery && draftRef.current?.id !== draftQuery) {
          const r = await api<{ draft: DesignDraft }>("/drafts/" + draftQuery);
          if (cancelled) return;
          if ((r.draft.warehouseId || undefined) !== id)
            throw new Error("This draft belongs to another warehouse.");
          draftRef.current = r.draft;
          restoreConfig(r.draft.config);
          setDraftContext(r.draft.context);
          setDesignOpen(r.draft.context.mode === "studio");
          setDraftStatus("Draft restored");
        }
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [id, draftQuery]);
  const saveDraft = useCallback(
    (
      next: WarehouseConfig,
      context: DraftInput["context"] = { mode: "template" },
    ) => {
      setDraftStatus("Saving draft…");
      const operation = draftQueue.current
        .catch(() => undefined)
        .then(async () => {
          const current = draftRef.current;
          const r = await api<{ draft: DesignDraft }>(
            "/drafts" + (current ? "/" + current.id : ""),
            current ? "PUT" : "POST",
            {
              config: next,
              warehouseId: id,
              context,
              version: current?.version,
            },
          );
          draftRef.current = r.draft;
          setDraftStatus(
            "Draft saved · " +
              new Date(r.draft.updatedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
          );
          if (!current)
            setDraftParams({ draft: r.draft.id }, { replace: true });
        });
      draftQueue.current = operation;
      return operation.catch((e) => {
        setDraftStatus("Draft not saved · " + errorText(e));
        throw e;
      });
    },
    [id, setDraftParams],
  );
  const layout = useMemo(() => generateLayout(config, "structure"), [config]);
  const selectPreviewLocation = useCallback((id: string) => {
    const zone = layout.locations.find((location) => location.id === id)?.zone;
    if (zone) setStep(zone === "storage" ? 1 : zone === "packing" || zone === "outbound" ? 2 : 0);
  }, [layout]);
  const changeConfig = (next: WarehouseConfig) => {
    setUndoConfig(config);
    setConfig(next);
  };
  const update = (key: keyof WarehouseConfig, value: string | number) =>
    changeConfig(updateTemplate(config, { [key]: value }, autoArrange));
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ warehouse: Warehouse }>(
        "/warehouses" + (id ? "/" + id : ""),
        id ? "PUT" : "POST",
        { config: warehouseConfig, version: existing?.version },
      );
      await draftQueue.current.catch(() => undefined);
      if (draftRef.current) {
        try {
          await api("/drafts/" + draftRef.current.id + "/complete", "POST", {
            version: draftRef.current.version,
          });
        } catch {
          /* The warehouse is saved; retaining a draft is safe. */
        }
      }
      await refresh();
      navigate("/app/warehouses/" + result.warehouse.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const extraFields = new Set<keyof WarehouseConfig>([
    "qualityStations",
    "returnsLanes",
    "yardDepth",
    "bins",
    "aisleWidth",
  ]);
  const lengthFields = new Set<keyof WarehouseConfig>([
    "width",
    "depth",
    "ceilingHeight",
    "yardDepth",
    "aisleWidth",
  ]);
  const numberControl = (f: (typeof numericFields)[number][number]) => {
    const length = lengthFields.has(f.key);
    const value = Number(
      config[f.key] ??
        (f.key === "ceilingHeight"
          ? Math.max(12, config.levels * 1.25 + 2.4)
          : f.key === "yardDepth"
            ? 12
            : 0),
    );
    return (
      <label key={f.key}>
        {f.label}
        <NumberInput
          value={length ? feet(value) : value}
          min={length ? feet(f.min) : f.min}
          max={f.max}
          step={length ? 1 : f.step || 1}
          integer={!length}
          onChange={(n) => update(f.key, length ? meters(n) : n)}
        />
      </label>
    );
  };
  const steps = ["Building", "Shelves", "Packing & trucks", "Finish"];
  if (id && !existing) return error ? <Notice>{error}</Notice> : <div className="full-loading">Loading warehouse design…</div>;
  if (designOpen)
    return (
      <DesignEditor
        config={warehouseConfig}
        records={existing?.records || []}
        itemMaster={existing?.itemMaster}
        draftStatus={draftStatus}
        draftContext={draftContext}
        onSaveDraft={saveDraft}
        onClose={(next) => {
          if (next) restoreConfig(next);
          setDesignOpen(false);
        }}
        onApply={(next) => {
          restoreConfig(next);
          setDesignOpen(false);
          setStep(3);
        }}
      />
    );
  if (config.design)
    return (
      <div className="builder-page">
        <Link className="back-link" to={id ? "/app/warehouses/" + id : "/app"}>
          ← Back
        </Link>
        <div className="builder-title">
          <div>
            <span className="eyebrow">CUSTOM WAREHOUSE DESIGN</span>
            <h1>{metadata.name}</h1>
            <p>
              {config.design.floors.length} floors ·{" "}
              {layout.capacity.toLocaleString()} storage bins ·{" "}
              {layout.locations.length.toLocaleString()} mapped addresses
            </p>
          </div>
          <button
            className="button secondary"
            onClick={() => setDesignOpen(true)}
          >
            Change shape or move shelves
          </button>
        </div>
        <div className="actions">
          <button
            className="button secondary small"
            onClick={() => {
              void saveDraft(warehouseConfig, { mode: "studio" }).catch(() => undefined);
            }}
          >
            Save draft
          </button>
          <span className="subtle" role="status">
            {draftStatus}
          </span>
        </div>
        <div className="design-review-scene">
          <SceneView
            config={config}
            records={existing?.records}
            itemMaster={existing?.itemMaster}
            designPreview
            mode={builderMode}
            onModeChange={setBuilderMode}
          />
        </div>
        {layout.errors.map((e) => (
          <p className="error" key={e}>
            {e}
          </p>
        ))}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button
            className="button"
            disabled={busy || layout.errors.length > 0}
            onClick={save}
          >
            {busy
              ? "Saving…"
              : id
                ? "Save warehouse design"
                : "Create warehouse"}
          </button>
        </div>
        <p className="subtle">
          Saved designs keep equipment, floor geometry and address mappings
          together. Existing inventory is validated before changes are accepted.
        </p>
      </div>
    );

  return (
    <div className="builder-page">
      <div className="builder-header">
        <Link className="back-link" to={id ? "/app/warehouses/" + id : "/app"}>
          ← {id ? "Back to warehouse" : "All warehouses"}
        </Link>
        <div className="actions">
          <button
            className="button secondary small"
            onClick={() => {
              void saveDraft(warehouseConfig).catch(() => undefined);
            }}
          >
            Save draft
          </button>
          <span className="subtle" role="status">
            {draftStatus}
          </span>
          <button
            className="button secondary small"
            disabled={!!id && !existing}
            onClick={() => setDesignOpen(true)}
          >
            Change building shape
          </button>
        </div>
      </div>
      <div className="builder-title">
        <div>
          <span className="eyebrow">MAKE IT YOURS</span>
          <h1>{id ? "Refine your space." : "Map a new warehouse."}</h1>
        </div>
        <span className="subtle">Step {step + 1} of 4</span>
      </div>
      <div className="builder-steps">
        {steps.map((s, i) => (
          <button
            key={s}
            onClick={() => setStep(i)}
            className={i === step ? "active" : ""}
          >
            <span>{i < step ? "✓" : i + 1}</span>
            {s}
          </button>
        ))}
      </div>
      <div className="builder-layout">
        <section className="builder-controls">
          <span className="eyebrow">
            0{step + 1} / {steps[step].toUpperCase()}
          </span>
          <h2>
            {
              [
                "Choose your building size.",
                "Add your shelves.",
                "Add tables and truck doors.",
                "Take a look and save.",
              ][step]
            }
          </h2>
          <p>
            {
              [
                "Name your warehouse. Choose its size and where trucks come in.",
                "An aisle is a path with shelves on both sides. Choose how many you need, or let us fit their length.",
                "Choose where boxes get packed and trucks leave.",
                "Check your building. Red messages tell you what needs changing.",
              ][step]
            }
          </p>
          {step === 0 && (
            <>
              <label>
                Warehouse name
                <input
                  value={metadata.name}
                  onChange={(e) => setMetadata({ ...metadata, name: e.target.value })}
                  maxLength={80}
                  placeholder="e.g. East Distribution Center"
                />
              </label>
              <label>
                Site / address
                <input
                  value={metadata.site}
                  onChange={(e) => setMetadata({ ...metadata, site: e.target.value })}
                  maxLength={120}
                  placeholder="e.g. Atlanta, GA"
                />
              </label>
              <span className="field-label">Truck path</span>
              <div className="template-options">
                {templates.map((t) => (
                  <button
                    className={config.template === t.id ? "selected" : ""}
                    onClick={() => update("template", t.id)}
                    key={t.id}
                  >
                    <strong>{t.name}</strong>
                    <small>{t.description}</small>
                    <span>{config.template === t.id ? "●" : "○"}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {step < 3 && (
            <div className="builder-assist">
              <label>
                <input
                  type="checkbox"
                  checked={autoArrange}
                  onChange={(e) => setAutoArrange(e.target.checked)}
                />
                Arrange things for me
              </label>
              <p>
                Add more shelves or doors and we grow the building to fit.
                Changing the length adjusts the shelves; doors and work areas
                follow the walls.
              </p>
              <strong>
                {formatFeet(config.width)} ft wide by {formatFeet(config.depth)}{" "}
                ft long
              </strong>
              <button
                className="text-button"
                disabled={!undoConfig}
                onClick={() => {
                  if (undoConfig) {
                    setConfig(undoConfig);
                    setUndoConfig(null);
                  }
                }}
              >
                Undo layout change
              </button>
            </div>
          )}
          {step < 3 && (
            <div className="field-grid">
              {numericFields[step]
                .filter((f) => !extraFields.has(f.key))
                .map(numberControl)}
            </div>
          )}
          {step < 3 &&
            numericFields[step].some((f) => extraFields.has(f.key)) && (
              <details className="builder-extra-options">
                <summary>More choices</summary>
                <div className="field-grid">
                  {numericFields[step]
                    .filter((f) => extraFields.has(f.key))
                    .map(numberControl)}
                </div>
              </details>
            )}
          {step === 0 && (
            <div className="info-box">
              <strong>
                {squareFeet(config.width * config.depth)} ft² of floor space
              </strong>
              <p>
                All measurements are in feet. Enter a size, then click away or
                press Enter.
              </p>
              <button
                className="button secondary small"
                onClick={() => setDesignOpen(true)}
              >
                Choose a shape or draw your own
              </button>
              <p>
                Pick a rectangle, L or T shape. Drag the corners to change it.
              </p>
            </div>
          )}
          {step === 1 && (
            <div className="info-box">
              <strong>Make aisles as long as the building allows</strong>
              <p>
                Each shelf section is about 8 ft long. We keep room at both ends
                for walking and work.
              </p>
              <button
                className="button secondary small"
                onClick={() =>
                  changeConfig(
                    arrangeTemplate({ ...config, autoFitAisles: true }, true),
                  )
                }
              >
                Fit aisle length to building
              </button>
              <p>Current aisle length: {formatFeet(config.bays * 2.4)} ft.</p>
            </div>
          )}
          {step === 1 && (
            <div className="field-grid">
              <label>
                Rack finish
                <select
                  value={config.rackFinish || "blue"}
                  onChange={(e) => update("rackFinish", e.target.value)}
                >
                  <option value="blue">CSCS blue</option>
                  <option value="graphite">Graphite steel</option>
                  <option value="teal">Industrial teal</option>
                </select>
              </label>
              <label>
                Floor finish
                <select
                  value={config.floorFinish || "concrete"}
                  onChange={(e) => update("floorFinish", e.target.value)}
                >
                  <option value="concrete">Concrete</option>
                  <option value="polished">Polished concrete</option>
                  <option value="slate">Slate gray</option>
                </select>
              </label>
            </div>
          )}
          {step === 1 && (
            <div className="info-box">
              <strong>{layout.capacity.toLocaleString()} storage spaces</strong>
              <p>
                {config.aisles} aisles × 2 faces × {config.bays} bays ×{" "}
                {config.levels} levels × {config.bins} bins
              </p>
              <code>A01-L-B01-L01-01</code>
            </div>
          )}
          {step === 3 && (
            <LayoutPlacement config={config} onChange={setConfig} />
          )}
          {step === 3 && (
            <dl className="review-list">
              <div>
                <dt>Warehouse</dt>
                <dd>{metadata.name || "Name required"}</dd>
              </div>
              <div>
                <dt>Flow</dt>
                <dd>{templates.find((t) => t.id === config.template)?.name}</dd>
              </div>
              <div>
                <dt>Footprint</dt>
                <dd>
                  {formatFeet(config.width)} × {formatFeet(config.depth)} ft
                </dd>
              </div>
              <div>
                <dt>Storage locations</dt>
                <dd>{layout.capacity.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Dock doors</dt>
                <dd>
                  {config.inboundDoors} inbound / {config.outboundDoors}{" "}
                  outbound
                </dd>
              </div>
              <div>
                <dt>Work areas</dt>
                <dd>
                  {config.stagingLanes} staging / {config.packStations} packing
                </dd>
              </div>
            </dl>
          )}
          {layout.errors.length > 0 && (
            <Notice>
              {layout.errors.map((e) => (
                <p key={e}>{e}</p>
              ))}
              <button
                className="text-button"
                onClick={() => changeConfig(arrangeTemplate(config))}
              >
                Make the building bigger →
              </button>
            </Notice>
          )}
          {error && <Notice>{error}</Notice>}
          <div className="builder-actions">
            {step > 0 && (
              <button
                className="button secondary"
                onClick={() => setStep((s) => s - 1)}
              >
                Back
              </button>
            )}
            {step < 3 ? (
              <button className="button" onClick={() => setStep((s) => s + 1)}>
                Continue <Icon name="arrow" />
              </button>
            ) : (
              <button
                className="button"
                disabled={
                  busy ||
                  !!layout.errors.length ||
                  metadata.name.trim().length < 2 ||
                  (!!id && !existing)
                }
                onClick={save}
              >
                {busy ? "Saving…" : id ? "Save layout" : "Create warehouse"}
                <Icon name="arrow" />
              </button>
            )}
          </div>
        </section>
        <section
          className={
            "builder-preview " +
            (previewExpanded ? "builder-preview-expanded" : "")
          }
        >
          <div className="preview-top">
            <span>
              <i className="dot" /> LIVE LAYOUT PREVIEW
            </span>
            <button
              className="view-tool"
              onClick={() => setPreviewExpanded((v) => !v)}
            >
              {previewExpanded ? "Close preview" : "Expand preview ↗"}
            </button>
          </div>
          <div className="builder-view-controls segmented">
            {warehouseViews.map(([view, label]) => (
              <button
                key={view}
                className={builderMode === view ? "active" : ""}
                onClick={() => setBuilderMode(view)}
              >
                {view === "orbit" ? "3D layout" : label}
              </button>
            ))}
          </div>
          <SceneView
            config={config}
            records={existing?.records}
            itemMaster={existing?.itemMaster}
            designPreview
            mode={builderMode}
            onModeChange={setBuilderMode}
            onSelect={selectPreviewLocation}
            focus={
              step === 0
                ? undefined
                : step === 1
                  ? "storage"
                  : step === 2
                    ? "packing"
                    : undefined
            }
          />
          <div className="preview-stats">
            <div>
              <strong>{squareFeet(config.width * config.depth)} ft²</strong>
              <span>Building footprint</span>
            </div>
            <div>
              <strong>{layout.capacity}</strong>
              <span>Storage locations</span>
            </div>
            <div>
              <strong>{config.levels}</strong>
              <span>Rack levels</span>
            </div>
          </div>
          <p className="preview-hint">
            Illustrative stock & equipment · Click a module to configure its
            area
          </p>
        </section>
      </div>
    </div>
  );
}
function RecordEditor({
  warehouse,
  location,
  record,
  onClose,
  onSaved,
}: {
  warehouse: Warehouse;
  location: Location;
  record?: OperationalRecord;
  onClose: () => void;
  onSaved: (w: Warehouse) => void;
}) {
  const defaultKind =
    location.zone === "storage"
      ? "Inventory"
      : location.zone === "packing"
        ? "Packing task"
        : location.zone === "staging"
          ? "Handling unit"
          : "Truck";
  const [draft, setDraft] = useState<OperationalRecord>(
    record || {
      id: "",
      kind: defaultKind,
      label: "",
      status: allowedStatuses[defaultKind][0],
      locationId: location.id,
      sku: "",
      quantity: 0,
      reference: "",
      destination: "",
      scheduledAt: "",
      notes: "",
      source: "Manual",
    },
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [photoBusy, setPhotoBusy] = useState(false),
    layout = generateLayout(warehouse.config);
  const update = (key: keyof OperationalRecord, value: string | number) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const permitted: Record<string, Zone[]> = {
    Inventory: ["storage"],
    Truck: ["inbound", "outbound"],
    "Handling unit": ["staging", "storage", "outbound"],
    "Packing task": ["packing"],
  };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ warehouse: Warehouse }>(
        "/warehouses/" +
          warehouse.id +
          "/records" +
          (record ? "/" + encodeURIComponent(record.id) : ""),
        record ? "PUT" : "POST",
        { version: warehouse.version, record: { ...draft, source: "Manual" } },
      );
      onSaved(result.warehouse);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={record ? "Edit record" : "Add a record"} onClose={onClose}>
      <form onSubmit={save}>
        <div className="field-grid">
          <label>
            Record type
            <select
              value={draft.kind}
              disabled={!!record}
              onChange={(e) => {
                const kind = e.target.value as OperationalRecord["kind"];
                setDraft((d) => ({
                  ...d,
                  kind,
                  status: allowedStatuses[kind][0],
                  locationId: layout.locations.find((l) =>
                    permitted[kind].includes(l.zone),
                  )!.id,
                }));
              }}
            >
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            ID
            <input
              required
              maxLength={64}
              value={draft.id}
              disabled={!!record}
              onChange={(e) => update("id", e.target.value)}
              placeholder="Unique record ID"
            />
          </label>
        </div>
        <label>
          Label
          <input
            required
            maxLength={100}
            value={draft.label}
            onChange={(e) => update("label", e.target.value)}
          />
        </label>
        <div className="field-grid">
          <label>
            Status
            <select
              value={draft.status}
              onChange={(e) => update("status", e.target.value)}
            >
              {allowedStatuses[draft.kind].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <LocationPicker layout={layout} value={draft.locationId} zones={permitted[draft.kind]}
            onChange={(id) => update("locationId", id)} />
          <label>
            SKU
            <input
              maxLength={64}
              value={draft.sku}
              onChange={(e) => update("sku", e.target.value)}
            />
          </label>
          <label>
            Quantity
            <input
              type="number"
              min={0}
              max={1000000}
              required
              value={draft.quantity}
              onChange={(e) => update("quantity", Number(e.target.value))}
            />
          </label>
          <label>
            Batch / lot
            <input
              maxLength={80}
              value={draft.batch || ""}
              onChange={(e) => update("batch", e.target.value)}
            />
          </label>
          <label>
            Unit of measure
            <input
              maxLength={20}
              value={draft.unit || ""}
              placeholder="units"
              onChange={(e) => update("unit", e.target.value)}
            />
          </label>
          <label>
            Reference / order / ASN (optional)
            <input
              maxLength={80}
              value={draft.reference}
              onChange={(e) => update("reference", e.target.value)}
            />
          </label>
          <label>
            Destination
            <input
              maxLength={120}
              value={draft.destination}
              onChange={(e) => update("destination", e.target.value)}
            />
          </label>
        </div>
        <label>
          Scheduled arrival / departure
          <input
            type="datetime-local"
            value={
              draft.scheduledAt
                ? new Date(
                    new Date(draft.scheduledAt).getTime() -
                      new Date(draft.scheduledAt).getTimezoneOffset() * 60000,
                  )
                    .toISOString()
                    .slice(0, 16)
                : ""
            }
            onChange={(e) =>
              update(
                "scheduledAt",
                e.target.value ? new Date(e.target.value).toISOString() : "",
              )
            }
          />
        </label>
        {draft.kind !== "Truck" && <PhotoEditor warehouseId={warehouse.id} value={draft.imageUrl || ""}
          onChange={(url) => update("imageUrl", url)} onBusy={setPhotoBusy} />}
        <label>
          Notes
          <textarea
            maxLength={1000}
            rows={3}
            value={draft.notes}
            onChange={(e) => update("notes", e.target.value)}
          />
        </label>
        {error && <Notice>{error}</Notice>}
        {draft.kind === "Truck" && (
          <div className="manifest-editor">
            <h3>Cargo manifest</h3>
            <p className="subtle">
              Individual cargo lines associated with this truck.
            </p>
            {(draft.cargo || []).map((item, index) => (
              <div className="manifest-line" key={index}>
                <input
                  aria-label={"Cargo ID " + (index + 1)}
                  placeholder="Cargo ID"
                  required
                  maxLength={64}
                  value={item.id}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      cargo: d.cargo!.map((c, i) =>
                        i === index ? { ...c, id: e.target.value } : c,
                      ),
                    }))
                  }
                />
                <input
                  aria-label={"Cargo SKU " + (index + 1)}
                  placeholder="SKU"
                  required
                  maxLength={64}
                  value={item.sku}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      cargo: d.cargo!.map((c, i) =>
                        i === index ? { ...c, sku: e.target.value } : c,
                      ),
                    }))
                  }
                />
                <input
                  aria-label={"Cargo quantity " + (index + 1)}
                  type="number"
                  min={1}
                  max={1000000}
                  required
                  value={item.quantity}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      cargo: d.cargo!.map((c, i) =>
                        i === index
                          ? { ...c, quantity: Number(e.target.value) }
                          : c,
                      ),
                    }))
                  }
                />
                <button
                  type="button"
                  aria-label={"Remove cargo line " + (index + 1)}
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      cargo: d.cargo!.filter((_, i) => i !== index),
                    }))
                  }
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-button"
              disabled={(draft.cargo?.length || 0) >= 100}
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  cargo: [...(d.cargo || []), { id: "", sku: "", quantity: 1 }],
                }))
              }
            >
              + Add cargo line
            </button>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy || photoBusy}>
            {busy ? "Saving…" : "Save record"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function download(name: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function AddressJump({
  config,
  onSelect,
}: {
  config: WarehouseConfig;
  onSelect: (id: string) => void;
}) {
  const [address, setAddress] = useState({
    aisle: 1,
    side: "L",
    bay: 1,
    level: 1,
    bin: 1,
  });
  const fields = [
    ["aisle", "Aisle", config.aisles],
    ["bay", "Bay", config.bays],
    ["level", "Level", config.levels],
    ["bin", "Bin", config.bins],
  ] as const;
  return (
    <form
      className="address-jump"
      onSubmit={(e) => {
        e.preventDefault();
        const pad = (n: number) => String(n).padStart(2, "0");
        onSelect(
          "A" +
            pad(address.aisle) +
            "-" +
            address.side +
            "-B" +
            pad(address.bay) +
            "-L" +
            pad(address.level) +
            "-" +
            pad(address.bin),
        );
      }}
    >
      <div>
        <strong>Go to an exact bin</strong>
        <small>Choose its full storage address.</small>
      </div>
      {fields.map(([key, label, max]) => (
        <label key={key}>
          {label}
          <select
            value={address[key]}
            onChange={(e) =>
              setAddress((a) => ({ ...a, [key]: Number(e.target.value) }))
            }
          >
            {Array.from({ length: max }, (_, i) => (
              <option key={i} value={i + 1}>
                {String(i + 1).padStart(2, "0")}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label>
        Rack face
        <select
          value={address.side}
          onChange={(e) => setAddress((a) => ({ ...a, side: e.target.value }))}
        >
          <option value="L">Left</option>
          <option value="R">Right</option>
        </select>
      </label>
      <button className="button small">Inspect bin →</button>
    </form>
  );
}
function Twin({ preview = false }: { preview?: boolean }) {
  const [occupancy, setOccupancy] = useState("all");
  const [directoryPage, setDirectoryPage] = useState({ key: "", index: 0 });
  const [capacityLocation, setCapacityLocation] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<"import" | "mappings" | null>(null);
  const [search, setSearch] = useSearchParams();
  const requestedData = preview ? null : search.get("data");
  const activeWorkflow = workflow || (
    requestedData === "mappings" ? "mappings" :
    requestedData === "inventory" || requestedData === "item-master" ? "import" : null
  );
  function closeWorkflow() {
    setWorkflow(null);
    if (requestedData) {
      const next = new URLSearchParams(search);
      next.delete("data");
      setSearch(next, { replace: true });
    }
  }
  const [operation, setOperation] = useState<{
    record: OperationalRecord;
    type: Operation["type"];
  } | null>(null);
  const [packagingRecord, setPackagingRecord] = useState<OperationalRecord | null>(null);
  const [rehearsal, setRehearsal] = useState(0);
  const [shipmentOpen, setShipmentOpen] = useState(false);
  const [focusAutomation, setFocusAutomation] = useState(false);
  const modelExporter = useRef<(() => Promise<Blob>) | null>(null);
  const [expanded, setExpanded] = useState(false),
    [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sharingStatus, setSharingStatus] = useState("");
  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"]'))
        setExpanded(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expanded]);
  const { id } = useParams(),
    [warehouse, setWarehouse] = useState<Warehouse | null>(() => {
      if (!preview) return null;
      const seed = showcaseWarehouse();
      return {
        id: "preview",
        ...seed,
        version: 1,
        events: [],
        createdAt: "",
        updatedAt: "",
      };
    }),
    [error, setError] = useState("");
  const [zone, setZone] = useState<Zone | "all">("all"),
    [selected, setSelected] = useState(""),
    [aisleView, setAisleView] = useState(preview),
    [mode, setMode] = useState<ViewMode>("orbit"),
    [query, setQuery] = useState(""),
    [editor, setEditor] = useState<{
      location: Location;
      record?: OperationalRecord;
    } | null>(null),
    [tab, setTab] = useState<"locations" | "records">("locations"),
    [tour, setTour] = useState(false),
    [deleting, setDeleting] = useState(false);
  const navigate = useNavigate(),
    refresh = useSession((s) => s.refresh);
  const load = useCallback(
    () =>
      api<{ warehouse: Warehouse }>("/warehouses/" + id)
        .then((r) => setWarehouse(r.warehouse))
        .catch((e) => setError(errorText(e))),
    [id],
  );
  useEffect(() => {
    if (!preview) void load();
  }, [load, preview]);
  const warehouseConfig = warehouse?.config;
  const warehouseRecords = warehouse?.records;
  const warehouseItems = warehouse?.itemMaster;
  const updateSimulation = useCallback((simulation: SimulationUpdate) => {
    setWarehouse(current => current?.id === simulation.id && current.version < simulation.version
      ? { ...current, ...simulation } : current);
  }, []);
  const overview = useMemo(() => {
    if (!warehouseConfig || !warehouseRecords) return null;
    const layout = generateLayout(warehouseConfig);
    const locationById = new Map(layout.locations.map((l) => [l.id, l]));
    const occupiedLocations = new Set<string>();
    const zoneCounts = new Map<Zone, number>();
    const recordsByLocation = new Map<string, OperationalRecord[]>();
    for (const record of warehouseRecords) {
      if (isPhysicalStock(record)) occupiedLocations.add(record.locationId);
      const zone = locationById.get(record.locationId)?.zone;
      if (zone) zoneCounts.set(zone, (zoneCounts.get(zone) || 0) + 1);
      const group = recordsByLocation.get(record.locationId);
      if (group) group.push(record);
      else recordsByLocation.set(record.locationId, [record]);
    }
    return { layout, locationById, occupiedLocations, zoneCounts, recordsByLocation,
      summary: operationalSummary({ config: warehouseConfig, records: warehouseRecords }, undefined, layout),
      items: indexItemMaster(warehouseItems) };
  }, [warehouseConfig, warehouseRecords, warehouseItems]);
  const visibleLocations = useMemo(() => {
    const term = query.toLowerCase().trim();
    if (!overview || tab !== "locations") return [];
    const matchingAliases = new Set((warehouseConfig?.locationMappings || [])
      .filter((mapping) => mapping.externalId.toLowerCase().includes(term)).map((mapping) => mapping.locationId));
    return overview.layout.locations.filter((l) =>
      (zone === "all" || l.zone === zone) &&
      (occupancy === "all" || l.zone === "storage" && overview.occupiedLocations.has(l.id) === (occupancy === "occupied")) &&
      (matchingAliases.has(l.id) || (l.code + " " + l.label).toLowerCase().includes(term)),
    );
  }, [warehouseConfig, overview, query, zone, occupancy, tab]);
  const visibleRecords = useMemo(() => {
    if (!warehouseRecords || !overview || tab !== "records") return [];
    return searchRecords(warehouseRecords, query).filter((r) =>
      zone === "all" || overview.locationById.get(r.locationId)?.zone === zone);
  }, [warehouseRecords, overview, tab, query, zone]);
  if (!warehouse || !overview)
    return (
      <div className="page">
        {error ? (
          <Notice>
            {error} <Link to="/app">Return to warehouses</Link>
          </Notice>
        ) : (
          <div className="full-loading">Assembling warehouse…</div>
        )}
      </div>
    );
  const { layout, locationById, occupiedLocations, zoneCounts, recordsByLocation, summary, items } = overview;
  const isTrainingCampus = !preview && warehouse.records.some(record => record.id === demoShipment.inbound);
  const location = locationById.get(selected);
  const records = recordsByLocation.get(selected) || [];
  const aliases = (warehouse.config.locationMappings || []).filter((m) => m.locationId === selected);
  const physical = records.filter(isPhysicalStock);
  const binCount = layout.racks.find((r) => r.aisle === location?.aisle && r.floorId === location?.floorId)?.bins
    ?? warehouse.config.bins;
  const packing = location?.zone === "storage" ? packCartons(physical.map((r) => ({
    item: items.get(itemKey(r.sku, r.unit)), quantity: r.quantity,
  })), storageBinSize(binCount)) : undefined;
  const directoryKey = [warehouse.id, zone, tab, query, occupancy].join(
    "|",
  );
  const directoryCount =
    tab === "locations" ? visibleLocations.length : visibleRecords.length;
  const pageSize = tab === "locations" ? 200 : 100;
  const pageCount = Math.max(1, Math.ceil(directoryCount / pageSize));
  const pageIndex = Math.min(
    directoryPage.key === directoryKey ? directoryPage.index : 0,
    pageCount - 1,
  );
  function visit(next: Zone | "all") {
    setFocusAutomation(false);
    setAisleView(false);
    setZone(next);
    setSelected("");
    setQuery("");
  }
  const tourZone =
    zone === "all" ? zones[0] : zones.find((z) => z.id === zone)!;
  async function remove(record: OperationalRecord) {
    if (
      !window.confirm(
        "Remove " + record.id + "? This will be recorded in activity.",
      )
    )
      return;
    try {
      const result = await api<{ warehouse: Warehouse }>(
        "/warehouses/" +
          warehouse!.id +
          "/records/" +
          encodeURIComponent(record.id),
        "DELETE",
        { version: warehouse!.version },
      );
      setWarehouse(result.warehouse);
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function deleteWarehouse() {
    if (
      !window.confirm(
        "Archive this warehouse and its records? You can restore it from the dashboard.",
      )
    )
      return;
    setDeleting(true);
    try {
      await api("/warehouses/" + warehouse!.id, "DELETE", {
        version: warehouse!.version,
      });
      await refresh();
      navigate("/app");
    } catch (e) {
      setError(errorText(e));
      setDeleting(false);
    }
  }
  return (
    <div className={"twin-page " + (preview ? "preview-page" : "")}>
      {preview && (
        <header className="preview-nav">
          <Brand />
          <Link className="button small" to="/auth?mode=register">
            Create your own workspace <Icon name="arrow" />
          </Link>
        </header>
      )}
      <header className="twin-header">
        <div>
          <Link className="back-link" to={preview ? "/" : "/app"}>
            ← {preview ? "Home" : "Warehouses"}
          </Link>
          <h1>{warehouse.config.name}</h1>
          <p>
            {warehouse.config.site && <>{warehouse.config.site} <span>·</span>{" "}</>}
            {formatFeet(warehouse.config.width)} ×{" "}
            {formatFeet(warehouse.config.depth)} ft <span>·</span>{" "}
            {layout.capacity.toLocaleString()} storage locations
          </p>
        </div>
        <div className="actions">
          <a className="button secondary small" href="#inventory">Find inventory</a>
          {isTrainingCampus && (
            <button className="button small" aria-expanded={shipmentOpen}
              onClick={() => setShipmentOpen(value => !value)}>
              {shipmentOpen ? "Hide shipment walkthrough" : "Follow a shipment"}
            </button>
          )}
          {!preview && hasParcelDemo(warehouse.config) && (
            <button className={isTrainingCampus ? "button secondary small" : "button small"} onClick={() => {
              setShipmentOpen(false);
              setSelected("");
              setAisleView(false);
              setTour(false);
              setMode("orbit");
              setFocusAutomation(true);
              setRehearsal((value) => value + 1);
              document.getElementById("warehouse-viewport")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}>Run parcel demo</button>
          )}
          {!preview && (
            <>
              <button
                className="button secondary small"
                onClick={() => setWorkflow("mappings")}
              >
                Map locations
              </button>
              <button
                className="button secondary small"
                onClick={() => setWorkflow("import")}
              >
                Import inventory / Item Master
              </button>
              {isDesktop && <button className="button secondary small" disabled={sharing} onClick={async () => {
                setSharing(true);
                setSharingStatus("");
                setError("");
                try {
                  if (await exportWarehouse(warehouse) === "saved") setSharingStatus("Warehouse file saved.");
                } catch (failure) {
                  setError(errorText(failure));
                } finally {
                  setSharing(false);
                }
              }}>{sharing ? "Exporting…" : "Export warehouse file"}</button>}
            </>
          )}
          {!preview && (
            <Link
              className="button secondary small"
              to={"/app/warehouses/" + id + "/edit" + (isTrainingCampus ? "?studio=1" : "")}
            >
              {isTrainingCampus ? "Open 2D Studio" : "Edit layout"}
            </Link>
          )}
          <button
            className="button small"
            onClick={() => {
              setTour((v) => !v);
              visit("inbound");
            }}
          >
            {tour ? "End guided tour" : "Take a guided tour"}{" "}
            <Icon name="arrow" />
          </button>
        </div>
      </header>
      {sharingStatus && <p className="subtle" role="status">{sharingStatus}</p>}
      {shipmentOpen && isTrainingCampus && (
        <ShipmentDemo warehouse={warehouse} onSaved={setWarehouse} onLocate={(locationId) => {
          if (!locationById.has(locationId)) return;
          setFocusAutomation(false);
          setAisleView(false);
          setTour(false);
          setZone("all");
          setMode(locationId.startsWith("mezz-") ? "plan" : "orbit");
          setSelected(locationId);
          document.getElementById("warehouse-viewport")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }} />
      )}
      {error && (
        <Notice>
          {error}
          <button
            className="text-button"
            onClick={() => {
              setError("");
              void load();
            }}
          >
            Reload warehouse
          </button>
        </Notice>
      )}
      <nav className="zone-nav">
        <button
          className={zone === "all" ? "active" : ""}
          onClick={() => visit("all")}
        >
          <Icon name="grid" />
          Overview
        </button>
        {zones.map((z) => (
          <button
            key={z.id}
            className={zone === z.id ? "active" : ""}
            onClick={() => visit(z.id)}
          >
            {z.name}
            <span className="zone-count">
              {zoneCounts.get(z.id) || 0}
            </span>
          </button>
        ))}
      </nav>
      <div className={"twin-layout" + (expanded ? " twin-layout-expanded" : "")}>
        <section className="viewport" id="warehouse-viewport">
          <div className="viewport-controls">
            <div className="segmented" role="group" aria-label="Camera view">
              <button className={aisleView && !selected ? "active" : ""} aria-pressed={aisleView && !selected}
                onClick={() => {
                  setSelected(""); setZone("all"); setMode("orbit"); setAisleView(true); setTour(false); setFocusAutomation(false);
                }}>
                Aisle view
              </button>
              {warehouseViews.map(([m, label]) => (
                <button
                  key={m}
                  className={mode === m && (!aisleView || !!selected) ? "active" : ""}
                  aria-pressed={mode === m && (!aisleView || !!selected)}
                  onClick={() => {
                    if (m === "orbit" && aisleView) setSelected("");
                    setAisleView(false); setMode(m); setFocusAutomation(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="viewport-tools">
              <button
                className="view-tool"
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? "Close expanded view" : "Expand view ↗"}
              </button>
              <span className="pill">
                {preview
                  ? "EXAMPLE WAREHOUSE"
                  : warehouse.records.some((r) => r.source === "Example")
                    ? "CONTAINS EXAMPLE DATA"
                    : warehouse.records.some((r) => r.source === "Imported")
                      ? "IMPORTED / MANUAL DATA"
                      : "MANUAL DATA"}
                <i className="dot" />
              </span>
            </div>
          </div>
          <SceneView
            config={warehouse.config}
            automation={warehouse.automation}
            records={warehouse.records}
            itemMaster={warehouse.itemMaster}
            selected={selected}
            focus={focusAutomation ? "automation-line" : aisleView ? "aisle-view" : zone === "all" ? undefined : zone}
            initialQuality={preview && isDesktop ? "studio" : "auto"}
            mode={mode}
            onSelect={setSelected}
            onModeChange={setMode}
            onModelReady={(exporter) => {
              modelExporter.current = exporter;
            }}
          />
          {tour && (
            <div className="tour-card">
              <span className="eyebrow">
                GUIDED TOUR / 0{zones.indexOf(tourZone) + 1}
              </span>
              <h2>{tourZone.name}</h2>
              <p>
                {tourZone.description}{" "}
                {
                  [
                    "Select a dock to inspect the assigned truck and its cargo notes.",
                    "Inspect a handling unit to see its status and next destination.",
                    "Choose a location by aisle, face, bay, level, and bin to inspect inventory.",
                    "Select a station to view its order, quantity, and shipping destination.",
                    "Inspect a departure dock to see the shipment reference and schedule.",
                  ][zones.indexOf(tourZone)]
                }
              </p>
              <div>
                <button
                  className="text-button"
                  onClick={() => {
                    const i = zones.indexOf(tourZone);
                    if (i > 0) visit(zones[i - 1].id);
                  }}
                  disabled={zones.indexOf(tourZone) === 0}
                >
                  ← Previous
                </button>
                <button
                  className="button small"
                  onClick={() => {
                    const i = zones.indexOf(tourZone);
                    if (i < 4) visit(zones[i + 1].id);
                    else {
                      setTour(false);
                      visit("all");
                    }
                  }}
                >
                  {zones.indexOf(tourZone) === 4 ? "Finish tour" : "Next area"}{" "}
                  →
                </button>
              </div>
            </div>
          )}
          {!!occupiedLocations.size && (zone === "all" || zone === "storage") && (
            <span className="carton-legend"><i /> Stock without a rendered carton</span>
          )}
          {focusAutomation && warehouse.automation && (
            <aside className="simulation-hud" aria-label="Parcel demo status">
              <a href="#automation-lab">Automation lab ↘</a>
              <span>{warehouse.automation.totes.filter((parcel) => parcel.status === "Delivered").length} delivered</span>
              <span>{warehouse.automation.elapsed.toFixed(0)} s</span>
            </aside>
          )}
          <div className="viewport-footer">
            <span>
              {mode === "walk"
                ? "WASD move · Arrows or drag to look · Space jump · Shift sprint · Esc exit"
                : mode === "plan" || mode === "side"
                  ? "Drag to pan · Scroll to zoom · Click a location to inspect"
                  : "Drag to orbit · Scroll to zoom · Click a location to inspect"}
            </span>
            <span>{selected || "WAREHOUSE OVERVIEW"}</span>
          </div>
        </section>
        <aside className="inspector">
          <div className="inspector-heading">
            <span className="eyebrow">
              {location ? "LOCATION INSPECTOR" : "STORAGE MAP"}
            </span>
            <h2>{location?.code || "Warehouse overview"}</h2>
            <p>
              {location
                ? location.label
                : "Select a bin in 3D or search the location directory to see its inventory."}
            </p>
          </div>
          {location ? (
            <>
              {!!aliases.length && <p className="location-aliases">CSCS location {aliases.map(({ externalId }) => (
                <code key={externalId}>{externalId}</code>
              ))}</p>}
              <div className="location-summary">
                <span className="pill">
                  {zones.find((z) => z.id === location.zone)?.name}
                </span>
                {location.zone === "storage" ? (
                  <span className={"stock-badge" + (physical.length ? " stocked" : "")}>
                    {physical.length ? "Occupied" : "Empty bin"}
                  </span>
                ) : <span>{records.length} record{records.length === 1 ? "" : "s"}</span>}
              </div>
              {!!packing?.cartons.length && (
                <p className="bin-carton-count">{packing.cartons.length} {packing.cartons.length === 1 ? "package" : "packages"} shown in 3D</p>
              )}
              {!!packing?.unrepresented && (
                <p className="stock-render-note">
                  Some stock is marked in amber. Check the records below for full quantities. 3D cartons depend on Item Master dimensions, available shelf space and the display limit.
                </p>
              )}
              {records.length ? (
                records.map((r) => {
                  const item = items.get(itemKey(r.sku, r.unit));
                  return <article className="record-card" key={r.id}>
                    <div>
                      <span
                        className={
                          "status " + (r.status === "On hold" ? "warning" : "")
                        }
                      >
                        {r.status}
                      </span>
                      <span className="source">{r.source}</span>
                    </div>
                    {r.imageUrl && <ProductPhoto url={r.imageUrl} label={r.label} />}
                    <h3>{item?.name || r.label}</h3>
                    <code>{r.id}</code>
                    <dl>
                      <div>
                        <dt>Type</dt>
                        <dd>{r.kind}</dd>
                      </div>
                      <div>
                        <dt>Quantity</dt>
                        <dd>
                          {r.quantity.toLocaleString()} {r.unit || "units"}
                        </dd>
                      </div>
                      {r.sku && (
                        <div>
                          <dt>SKU</dt>
                          <dd>{r.sku}</dd>
                        </div>
                      )}
                      {r.batch && <div><dt>Batch</dt><dd>{r.batch}</dd></div>}
                      {item && (
                        <div><dt>W × D × H</dt><dd>{formatFeet(item.width, 2)} × {formatFeet(item.depth, 2)} × {formatFeet(item.height, 2)} ft</dd></div>
                      )}
                      {item?.packaging && (
                        <div><dt>Packaging</dt><dd>{cartonStyles[item.packaging.style]}{item.packaging.unitsPerCarton ?
                          ` · ${item.packaging.unitsPerCarton} per carton` : ""}</dd></div>
                      )}
                      {r.reference && (
                        <div>
                          <dt>Reference</dt>
                          <dd>{r.reference}</dd>
                        </div>
                      )}
                      {r.destination && (
                        <div>
                          <dt>Destination</dt>
                          <dd>{r.destination}</dd>
                        </div>
                      )}
                      {r.scheduledAt && (
                        <div>
                          <dt>Scheduled</dt>
                          <dd>{new Date(r.scheduledAt).toLocaleString()}</dd>
                        </div>
                      )}
                    </dl>
                    {(item?.itemMasterUrl || r.inventoryUrl) && (
                      <div className="record-platform-links">
                        {item?.itemMasterUrl && <a className="text-button" href={item.itemMasterUrl} target="_blank" rel="noopener noreferrer">Item Master ↗</a>}
                        {r.inventoryUrl && <a className="text-button" href={r.inventoryUrl} target="_blank" rel="noopener noreferrer">Inventory in CSCS ↗</a>}
                      </div>
                    )}
                    {r.notes && <p>{r.notes}</p>}
                    {!!r.cargo?.length && (
                      <div className="cargo-list">
                        <h4>Cargo manifest</h4>
                        {r.cargo.map((c) => (
                          <div key={c.id}>
                            <code>{c.id}</code>
                            <span>{c.sku}</span>
                            <strong>{c.quantity} units</strong>
                          </div>
                        ))}
                      </div>
                    )}
                    {!preview && (
                      <div className="operation-buttons">
                        {r.sku && isPhysicalStock(r) &&
                          <button className="button secondary small" onClick={() => setPackagingRecord(r)}>Packaging</button>}
                        {availableOperations(r).map((type) => (
                          <button
                            className="button secondary small"
                            key={type}
                            onClick={() => setOperation({ record: r, type })}
                          >
                            {type.charAt(0).toUpperCase() + type.slice(1)}
                          </button>
                        ))}
                      </div>
                    )}
                    {!preview && (
                      <div className="record-actions">
                        <button
                          className="text-button"
                          onClick={() => setEditor({ location, record: r })}
                        >
                          Edit record
                        </button>
                        <button
                          className="text-button danger"
                          onClick={() => void remove(r)}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </article>;
                })
              ) : (
                <div className="location-empty">
                  <Icon />
                  <h3>No records at this location.</h3>
                  <p>
                    {preview
                      ? "Explore the other example locations."
                      : "Add a record to bring operational context into this space."}
                  </p>
                </div>
              )}
              {!preview && (
                <button
                  className="button full"
                  onClick={() => setEditor({ location })}
                >
                  <Icon name="plus" />
                  Add record here
                </button>
              )}
              {!preview && !["inbound", "outbound"].includes(location.zone) && (
                <button
                  className="button secondary full"
                  onClick={() => setCapacityLocation(location.id)}
                >
                  Set location capacity
                </button>
              )}
              {summary.capacities
                .filter((r) => r.locationId === location.id)
                .map((r) => (
                  <p className="capacity-readout" key={r.locationId}>
                    Location capacity:{" "}
                    <strong>
                      {r.used} / {r.capacity} {r.unit}
                    </strong>
                  </p>
                ))}
              <button className="text-button" onClick={() => setSelected("")}>
                Clear selection
              </button>
            </>
          ) : (
            <>
              <div className="inspector-metrics">
                <div>
                  <strong>{summary.occupied.toLocaleString()}</strong>
                  <span>Occupied bins</span>
                </div>
                <div>
                  <strong>{(layout.capacity - summary.occupied).toLocaleString()}</strong>
                  <span>Empty bins</span>
                </div>
              </div>
              <div className="address-guide">
                <span className="eyebrow">A LOCATION YOU CAN READ</span>
                <code>A01-L-B01-L01-01</code>
                <p>Aisle · Rack face · Bay · Level · Bin</p>
                <small>
                  Use the directory below to find an exact address. All
                  locations are generated from your layout.
                </small>
              </div>
              <div className="data-note">
                <span className="dot" />{" "}
                {preview
                  ? "Clearly labeled example data"
                  : "Saved manual, imported, and labeled example records"}
                <p>
                  {preview
                    ? "This warehouse is for exploration. Create a workspace to save your own."
                    : "SCOTI is not connected. Movement is represented by saved locations and statuses."}
                </p>
              </div>
            </>
          )}
        </aside>
      </div>
      <nav className="workspace-shortcuts" aria-label="Warehouse tools">
        <a href="#inventory">Inventory & photos</a><a href="#warehouse-directory">Location directory</a>
        {!preview && <button onClick={() => setWorkflow("import")}>Import warehouse data</button>}
        <a href="#warehouse-activity">Recent activity</a>
      </nav>
      <InventoryExplorer records={warehouse.records} items={items}
        onInspect={(r) => {
          setSelected(r.locationId); setZone("all"); setMode("orbit");
          document.getElementById("warehouse-viewport")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
        onEdit={preview ? undefined : (r) => { const location = locationById.get(r.locationId); if (location) setEditor({ location, record: r }); }}
        onAdd={preview ? undefined : () => { const location = layout.locations.find((l) => l.zone === "storage"); if (location) setEditor({ location }); }}
      />
      {!preview && <AutomationPanel key={warehouse.id} warehouse={warehouse} onChange={setWarehouse}
        onSimulation={updateSimulation} rehearsal={rehearsal} suspended={shipmentOpen} />}
      <OperationsOverview
        summary={summary}
        onSelect={(id) => {
          setSelected(id);
          setZone("all");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
      <section className="directory" id="warehouse-directory">
        <div className="list-heading">
          <div className="segmented">
            <button
              className={tab === "locations" ? "active" : ""}
              onClick={() => setTab("locations")}
            >
              Location directory
            </button>
            <button
              className={tab === "records" ? "active" : ""}
              onClick={() => setTab("records")}
            >
              Operational records
            </button>
          </div>
          <input
            className="search"
            aria-label="Search locations or records"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === "locations"
                ? "Find an address, e.g. A01-L-B01"
                : "Find an ID, SKU, or reference"
            }
          />
        </div>
        {tab === "locations" && <div className="occupancy-filter">
          <label>Bin occupancy <select value={occupancy} onChange={(e) => setOccupancy(e.target.value)}>
            <option value="all">All locations</option>
            <option value="occupied">Occupied bins</option>
            <option value="empty">Empty bins</option>
          </select></label>
        </div>}
        {tab === "locations" && !warehouse.config.design && (
          <AddressJump
            config={warehouse.config}
            onSelect={(id) => {
              setSelected(id);
              setZone("storage");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        )}
        {tab === "locations" ? (
          <div className="location-grid">
            {visibleLocations
              .slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
              .map((l) => (
                <button
                  key={l.id}
                  className={selected === l.id ? "selected" : ""}
                  onClick={() => {
                    setSelected(l.id);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  <span
                    className="location-dot"
                    style={{
                      background: occupiedLocations.has(l.id)
                        ? "#367fe8"
                        : "#ced9e5",
                    }}
                  />
                  <strong>{l.code}</strong>
                  <small>
                    {l.zone === "storage" ? (occupiedLocations.has(l.id) ? "Occupied bin" : "Empty bin") : l.label}
                  </small>
                </button>
              ))}
            {!visibleLocations.length && <p>No matching locations.</p>}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID / label</th>
                  <th>Type</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th>Quantity</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {visibleRecords
                  .slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
                  .map((r) => (
                    <tr key={r.id} onClick={() => setSelected(r.locationId)}>
                      <td>
                        <button
                          className="text-button"
                          onClick={() => {
                            setSelected(r.locationId);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {r.id}
                        </button>
                        <small>{r.label}</small>
                      </td>
                      <td>{r.kind}</td>
                      <td>
                        <code>{r.locationId}</code>
                      </td>
                      <td>
                        <span className="status">{r.status}</span>
                      </td>
                      <td>
                        {r.quantity} {r.unit || "units"}
                      </td>
                      <td>{r.source}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!visibleRecords.length && (
              <p className="subtle">No matching records.</p>
            )}
          </div>
        )}
        {pageCount > 1 && (
          <nav className="directory-pagination" aria-label="Directory pages">
            <button
              className="button secondary small"
              disabled={pageIndex === 0}
              onClick={() =>
                setDirectoryPage({ key: directoryKey, index: pageIndex - 1 })
              }
            >
              Previous page
            </button>
            <span aria-live="polite">
              Page {pageIndex + 1} of {pageCount} · {directoryCount} matches
            </span>
            <button
              className="button secondary small"
              disabled={pageIndex === pageCount - 1}
              onClick={() =>
                setDirectoryPage({ key: directoryKey, index: pageIndex + 1 })
              }
            >
              Next page
            </button>
          </nav>
        )}
        <div className="directory-footer">
          <button
            className="text-button"
            disabled={exporting}
            onClick={async () => {
              if (!modelExporter.current) {
                setError("The 3D model is not available yet.");
                return;
              }
              setExporting(true);
              try {
                const blob = await modelExporter.current();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = warehouse.config.name + ".glb";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (e) {
                setError(errorText(e));
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? "Preparing model…" : "Export 3D model for Blender (.glb) ↓"}
          </button>
          <a className="text-button model-credit" href="/models/warehouse-details.glb" download="warehouse-studio-models.glb">
            Download rack and fixture models (.glb) ↓
          </a>
          <a className="text-button model-credit" href="/models/warehouse-operations.glb" download="warehouse-operations.glb">
            Download operations and grounds models (.glb) ↓
          </a>
          <span>
            {tab === "locations"
              ? visibleLocations.length
              : visibleRecords.length}{" "}
            matching {tab}
            {directoryCount > pageSize
              ? " · Use the page controls to browse every match."
              : ""}
          </span>
          {!preview && (
            <div>
              <button
                className="text-button"
                onClick={() =>
                  download(
                    warehouse.config.name + "-layout.json",
                    JSON.stringify(
                      {
                        units: "meters",
                        displayUnits: "feet",
                        config: warehouse.config,
                        locations: layout.locations,
                      },
                      null,
                      2,
                    ),
                    "application/json",
                  )
                }
              >
                Export layout ↓
              </button>
              <button
                className="text-button"
                onClick={() => {
                  download(
                    warehouse.config.name + "-records.csv",
                    exportCsv(warehouse.records),
                    "text/csv",
                  );
                }}
              >
                Export records ↓
              </button>
            </div>
          )}
        </div>
      </section>
      {!preview && (
        <details className="warehouse-management">
          <summary id="warehouse-activity">Warehouse management & activity</summary>
          <div className="activity-list">
            {[...warehouse.events]
              .reverse()
              .slice(0, 10)
              .map((e) => (
                <div key={e.id}>
                  <span className="dot" />
                  <div>
                    <strong>{e.action}</strong>
                    <p>{e.message}</p>
                    <small>
                      {e.actor} · {new Date(e.at).toLocaleString()}
                    </small>
                  </div>
                </div>
              ))}
          </div>
          <button
            className="text-button danger"
            disabled={deleting}
            onClick={deleteWarehouse}
          >
            {deleting ? "Archiving…" : "Archive warehouse"}
          </button>
        </details>
      )}
      {capacityLocation && (
        <CapacityDialog
          warehouse={warehouse}
          locationId={capacityLocation}
          onClose={() => setCapacityLocation(null)}
          onSaved={setWarehouse}
        />
      )}
      {activeWorkflow === "import" && (
        <CsvImport
          warehouse={warehouse}
          initialMode={requestedData === "item-master" ? "item-master" : "inventory"}
          onClose={closeWorkflow}
          onSaved={setWarehouse}
        />
      )}
      {packagingRecord && (
        <PackagingEditor warehouse={warehouse} record={packagingRecord}
          item={items.get(itemKey(packagingRecord.sku, packagingRecord.unit))}
          onClose={() => setPackagingRecord(null)} onSaved={setWarehouse} />
      )}
      {activeWorkflow === "mappings" && (
        <LocationMappings
          warehouse={warehouse}
          onClose={closeWorkflow}
          onSaved={setWarehouse}
        />
      )}
      {operation && (
        <OperationDialog
          warehouse={warehouse}
          record={operation.record}
          type={operation.type}
          onClose={() => setOperation(null)}
          onSaved={setWarehouse}
        />
      )}
      {editor && (
        <RecordEditor
          warehouse={warehouse}
          location={editor.location}
          record={editor.record}
          onClose={() => setEditor(null)}
          onSaved={setWarehouse}
        />
      )}
    </div>
  );
}
function Activity() {
  const { warehouses, refresh } = useSession(),
    [error, setError] = useState("");
  useEffect(() => {
    refresh().catch((e) => setError(errorText(e)));
  }, [refresh]);
  const entries = warehouses
    .flatMap((w) =>
      w.events.map((e) => ({
        ...e,
        warehouse: w.config.name,
        warehouseId: w.id,
      })),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">WORKSPACE HISTORY</span>
          <h1>Activity</h1>
          <p>A clear record of changes across your warehouses.</p>
        </div>
      </header>
      {error && <Notice>{error}</Notice>}
      <div className="activity-list">
        {entries.map((e) => (
          <div key={e.id}>
            <span className="dot" />
            <div>
              <strong>
                {e.action}{" "}
                <Link to={"/app/warehouses/" + e.warehouseId}>
                  {e.warehouse}
                </Link>
              </strong>
              <p>{e.message}</p>
              <small>
                {e.actor} · {new Date(e.at).toLocaleString()}
              </small>
            </div>
          </div>
        ))}
        {!entries.length && (
          <div className="empty-state">
            <h2>No activity yet.</h2>
            <p>Changes will appear after you create a warehouse.</p>
          </div>
        )}
      </div>
    </div>
  );
}
function Connections() {
  const warehouses = useSession((session) => session.warehouses);
  const refresh = useSession((session) => session.refresh);
  const [error, setError] = useState("");
  useEffect(() => {
    void refresh().catch((error) => setError(errorText(error)));
  }, [refresh]);
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <h1>CSCS data</h1>
          <p>Map locations, import Item Master dimensions, and load inventory by address.</p>
        </div>
      </header>
      {error && <Notice>{error}</Notice>}
      <section className="connection-card connection-overview">
        <h2>SCOTI</h2>
        <span className="pill">CSV import</span>
        <p>Include the HTTPS links to your Item Master and inventory records in the CSV. They open from the bin inspector.</p>
        <small>Live sync requires the approved SCOTI API, authentication, and field mapping.</small>
      </section>
      <div className="connection-warehouses">
        {warehouses.map((warehouse) => {
          const route = "/app/warehouses/" + warehouse.id;
          const lastImport = warehouse.events.findLast((event) => event.action === "CSV imported");
          return (
            <article className="connection-card" key={warehouse.id}>
              <h2>{warehouse.config.name}</h2>
              <dl className="connection-metrics">
                <div><dt>Location mappings</dt><dd>{warehouse.config.locationMappings?.length || 0}</dd></div>
                <div><dt>Item Master entries</dt><dd>{warehouse.itemMaster?.length || 0}</dd></div>
                {lastImport && <div><dt>Last CSV import</dt><dd>{new Date(lastImport.at).toLocaleDateString()}</dd></div>}
              </dl>
              <div className="actions">
                <Link className="button secondary small" to={route + "?data=mappings"}>Map location IDs</Link>
                <Link className="button secondary small" to={route + "?data=item-master"}>Import Item Master</Link>
                <Link className="button small" to={route + "?data=inventory"}>Import inventory</Link>
              </div>
            </article>
          );
        })}
      </div>
      {!warehouses.length && !error && <Link className="button" to="/app">Open warehouses <Icon name="arrow" /></Link>}
    </div>
  );
}
export function App() {
  const initialize = useSession((s) => s.initialize);
  useEffect(() => {
    void initialize();
  }, [initialize]);
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={isDesktop ? <Navigate to="/app" replace /> : <Landing />} />
        <Route path="/auth" element={isDesktop ? <Navigate to="/app" replace /> : <Auth />} />
        <Route path="/preview" element={<Twin preview />} />
        <Route path="/app" element={<Protected />}>
          <Route index element={<Dashboard />} />
          <Route path="new" element={<Builder />} />
          <Route path="warehouses/:id" element={<Twin />} />
          <Route path="warehouses/:id/edit" element={<Builder />} />
          <Route path="activity" element={<Activity />} />
          <Route path="connections" element={<Connections />} />
        </Route>
        <Route
          path="*"
          element={
            <div className="empty-state">
              <h1>Page not found.</h1>
              <Link className="button" to="/">
                Return home
              </Link>
            </div>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
