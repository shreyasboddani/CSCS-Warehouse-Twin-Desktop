# CSCS Warehouse Twin

Warehouse layout and operations workspace with an interactive Three.js facility and a downloadable desktop edition. This repository is the independent desktop edition. Desktop workspaces use SQLite on each computer. The original web repository manages its own Vercel deployment.

## Desktop edition

- **Mac (Apple silicon)** — Open the DMG and drag Warehouse Twin into Applications. Preview builds are ad-hoc signed and have not been notarized.
- **Windows (x64)** — Run the installer. It includes the runtime and requires no hosting account or Node.js installation. Preview installers are unsigned.
- The app opens your most recently used local profile. New installations start with **Account 1**. Select **Manage profiles** in the sidebar to add, switch, or rename local profiles. Existing desktop profiles keep their saved warehouses.
- Open a warehouse and select **Export warehouse file** to save a portable `.cscswarehouse` file. On another computer or profile, use **Import warehouse file** from **Warehouses**. Imports create a new copy with the layout, location mappings, inventory, Item Master, activity history, and uploaded product photos. Automation starts a new session from the saved equipment configuration.
- Use **Workspace → Show Local Data Folder** to locate the local SQLite database.
- For development, use Node.js 24 and run `npm ci` followed by `npm run desktop`. Build preview packages with `npm run package:mac` or `npm run package:win`.
- In the viewport, choose **Ray-trace this view** to save the current camera as a PNG using Blender Cycles. Install Blender 4.5 or later on that computer. Select **Aisle view** for the overhead lights, soft shelf shadows and practical aisle lighting. To render a previously exported model, use **Workspace → Render a GLB in Blender**.

## Desktop updates

Every push to `main` starts a desktop release workflow. It validates the source, packages Mac and Windows from the same commit, and checks that the packaged warehouse model and interface assets match the build before publishing either download. If a newer push supersedes a build, the workflow publishes the newer successful build. The original web deployment is separate.

Install the latest build from [GitHub Releases](https://github.com/shreyasboddani/CSCS-Warehouse-Twin-Desktop/releases) once. Thereafter, **Updates → Check for Updates** checks immediately. The app also checks periodically in the background. Preview builds notify you when a compatible release is available and open its download page. Publisher-signed builds download stable updates automatically and install them when the app quits. This preserves your SQLite workspace and keeps updates from interrupting an editing session.

### Enable signed releases

Add the following repository Actions secrets using the publisher's signing credentials. Keep certificates and passwords out of the repository and app. When the secrets are configured, run **Desktop release** on `main` or push a change. The workflow verifies the platform signatures and publishes the update manifests together with both installers. Until all signing secrets are available, the same workflow publishes prereleases for manual installation.

| Platform | Required Actions secrets |
| --- | --- |
| macOS | `MAC_CSC_LINK` with a base64-encoded Developer ID Application certificate and private key, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` |
| Windows | `WIN_CSC_LINK` with a base64-encoded Authenticode certificate and private key suitable for CI, and `WIN_CSC_KEY_PASSWORD` |

## Studio scene

**Explore the example** opens directly inside a stocked aisle in Studio detail. The example uses labeled fictional inventory and includes empty locations to demonstrate inspection. Template and custom layouts use the same Blender-modeled rack parts, pallet, forklift, carton and high-bay fixtures. The geometry retains dimensions and orientation from the floor plan.

Warehouse surfaces use 4K concrete color and normal maps, layered cladding with a separate precast base, clipped slab joints, and an HDR warehouse environment. Studio detail adds welded-wire decking, powder-coat texture and embossed carton fibers. Set Graphics to **Performance** for large scenes. The bundled model library can be downloaded from the workspace export controls and opened in Blender. See [asset credits](public/materials/ATTRIBUTION.md).

In **Overview → Complete building**, explore the paved truck court, perimeter road, staff parking, lighting and tree belt. Select **Loading yard** for a closer view of the docks and any parked trailer. The operations kit models docked trucks, staff, packing and inspection benches, rollers, belts, diverters, returns cages and warehouse robots. Graphics **Performance** keeps the operations equipment and uses simpler trees and building detail, smaller render targets, and fewer render passes.

**Top view** and **Side view** are orthographic views. Drag to pan and scroll to zoom. Use **Fit view** to return to the current view's framing, **Roof off** to keep exterior walls visible, and **No walls** to expose the entire interior layout. In **Aisle view**, select an aisle to go directly to it. Large buildings reuse rack geometry and hide distant floating labels so the whole footprint stays readable.

## Import inventory and Item Master

1. Open **Connections → CSCS data**, choose a warehouse, and select **Map location IDs**. A mapped code resolves to its aisle, rack face, bay, level and bin.
2. Open **Import inventory / Item Master**, choose **Item Master**, and download its CSV template. Include the exact SKU and inventory unit, product name, width, depth, height and dimension unit. The dimensions must describe one unit of the inventory quantity, for example one case. Accepted dimension units are `mm`, `cm`, `m`, `in` and `ft`.
3. Choose **Inventory & records** and download the short inventory template or the full operational-record template. Keep inventory record IDs stable across exports, and include quantity zero for depleted records. The importer updates listed IDs and retains other records. Review the preview before confirming.
4. To open the source screens from the inspector, include optional HTTPS `itemMasterUrl` and `inventoryUrl` columns in the corresponding exports. Live SCOTI synchronization requires the approved API, authentication details, and a confirmed field mapping.

Cartons stay at Item Master scale in both layout types. Empty bins are selectable. An amber marker identifies stock that cannot all be represented in the shelf geometry. The location inspector always shows the saved quantities.

For eaches with small Item Master dimensions, the renderer groups stock into cartons sized to fit the units. Larger items and stock already counted by case use individual packages. Use **Packaging** on the bin inspector to choose kraft, white, or a timber crate, or to set the units per carton for that SKU and stock unit. Catalog re-imports retain these local presentation settings.

## Fulfillment campus simulation

In the fulfillment campus demo, **Run parcel demo** starts the standard, unreadable-label, oversize, and mezzanine tote cases alongside robot missions. **Follow a shipment** lets you receive an inbound manifest, put stock away upstairs, pick it, pack it, load a trailer, and dispatch it. **Open 2D Studio** exposes the editable floors and equipment connections. Parcel tracks and robot missions simulate material handling locally.

In **Walk**, use **WASD** to move, **arrow keys** or drag to look, **Space** to jump, **Shift** to sprint, and **Esc** to return to the overview. Click the floor to follow a walkable route or a location to inspect it.

To provision the fixture for a desktop account, save eight JPEGs named `product-0.jpg` through `product-7.jpg` in a temporary folder and run `node --import tsx scripts/seed-operations-demo.ts existing-warehouse.db photo-folder`. The script adds one warehouse to a single local account, stores its images in SQLite and leaves any existing demo untouched.

## Run the web edition locally

Requires Node.js 24+ for the SQLite backend.

```sh
npm ci
npm run dev
```

Open http://localhost:5173. The command also starts the API on port 4310. Register a local workspace and create a warehouse. Data persists in var/warehouse.db; keep that directory when restarting. Examples are explicitly labeled and never replace existing records.

```sh
npm run typecheck
npm run lint
npm run test
npm run build
npm start
```

After building, npm start serves the app and API at http://localhost:4310. For HTTPS hosting configure NODE_ENV=production, PUBLIC_ORIGIN to the exact public origin, DB_PATH to durable storage, and PORT as needed. The process binds to localhost for a reverse proxy. Production cookies require HTTPS. Vite preview does not start the API.

## Current features

- Accounts, isolated workspaces, persistent warehouse CRUD, optimistic versions and activity history.
- Through/U/L templates, stable aisle/bay/level/bin addresses, dock and workstation counts, quality/returns areas, finish and height options, yard sizing, and zone offsets with boundary/overlap validation.
- Detailed racks/cartons/pallets, docked trucks, packing/scanning equipment, complete architecture, cutaway/exterior views, roof/trusses/lights, yard markings and service fixtures.
- Orbit/top/walk modes, smooth area navigation, exact bin selection, inspector, fullscreen views and GLB export. SVG dashboard thumbnails and WebGL fallback.
- Manual records/cargo manifests; validated CSV preview and atomic import; alias mapping; CSV/layout exports.
- Guarded arrival, whole-manifest receiving with inbound departure, putaway, transfer, pick, pack, load, partial/full unload, counted adjustments, dispatch, hold/release. Quantity conservation and SKU/batch retention.

## Product limits and next work

The scene visualizes saved state rather than autonomously simulating warehouse operations. Staff, forklifts and equipment are illustrative fixtures. The viewport draws up to 32 dimensioned cartons per bin where they fit, with an amber marker for the remaining stock. Walking avoids racks and packing benches; small decorative fixtures are not all collision obstacles yet.

Templates currently generate rectangular facilities with standard rack modules. Irregular buildings, arbitrary wall/door editing, individual rack rearrangement, partial receipts/discrepancies, dedicated quality/returns workflows, weight/dimensional capacity, fleet telemetry, conveyor routing and industry-specific processes remain future work. SCOTI integration awaits supported documentation and an approved environment.

Before customer launch, complete identity recovery/verification, workspace roles/membership, staging deployment validation and off-site backup/recovery operations, observability, security review, broad device/accessibility coverage, retention controls and commercial requirements. Local checks are not production certification.

## Architecture

- src/domain: schemas, deterministic layout/operations, CSV validation, navigation and exterior dock placement.
- server/index.ts: authorized API, SQLite, sessions, guarded writes and activity.
- src/app: session/API service, workflow dialogs, SVG floor plans.
- src/scene: optional lazy renderer/controller and procedural facility models.
- src/App.tsx: routes, dashboard, builder, inspection/directory, accounts.

Read docs/PROJECT_CONTRACT.md, docs/DATA_MODEL.md and docs/DESIGN_SYSTEM.md before changes. Shared saved state is the source of truth; 3D never mutates business state independently.

## Release hardening and deployment

Location quantity limits, operational summaries/exception links, manifest ownership protection, cycle counts, complete directory pagination, recoverable warehouse archive/restore and backup/restore CLI are implemented. Docker/Compose packaging is provided. Read docs/DEPLOYMENT.md for runtime and recovery instructions and docs/RELEASE_READINESS.md for the exact release gates. The product is not yet certified ready for unrestricted client launch.

## Vercel and Neon

See [docs/VERCEL.md](docs/VERCEL.md) for a separate Neon project, server-only DATABASE_URL, PUBLIC_ORIGIN, preview isolation, and deployment acceptance checks. The public landing page has a real interactive example and responsive product walkthrough. A live deployment still needs your environment configuration and the release gates in docs/RELEASE_READINESS.md.
