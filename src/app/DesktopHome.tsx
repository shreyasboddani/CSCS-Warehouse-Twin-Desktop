import { Link } from "react-router-dom";
import { useSession } from "./service";
import { Brand, Icon } from "./ui";

export function DesktopHome() {
  const user = useSession((session) => session.user);
  return (
    <main className="desktop-home">
      <figure>
        <img src="/desktop/warehouse-cinematic.jpg" alt="Blender render from inside aisle A01, with labeled cartons on the lower shelves and empty bins above." />
        <figcaption>Aisle A01 · Blender render of the example warehouse</figcaption>
      </figure>
      <div className="desktop-home-content">
        <Brand />
        <div>
          <h1>Warehouse Twin</h1>
          <p>Locate stock by aisle, bay, level and bin. See Item Master dimensions in 3D and keep your workspace on this computer.</p>
          <div className="desktop-home-actions">
            <Link className="button" to={user ? "/app" : "/auth?mode=register"}>
              {user ? "Open workspace" : "Create local workspace"} <Icon name="arrow" />
            </Link>
            {!user && <Link className="desktop-secondary" to="/auth">Sign in</Link>}
            <Link className="desktop-secondary" to="/preview">Explore the example</Link>
          </div>
        </div>
        <span className="desktop-home-status"><i /> Local storage</span>
      </div>
    </main>
  );
}
