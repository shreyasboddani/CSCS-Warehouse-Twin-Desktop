import { useEffect, useState } from "react";
import { api, useSession } from "./service";
import type { User } from "./service";
import { Modal } from "./WarehouseWorkflows";

const path = "/desktop/profiles";
type ProfileList = { profiles: { id: string; name: string }[]; activeId: string };

export function LocalProfiles({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ProfileList>();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const user = useSession(session => session.user);
  const reload = () => api<ProfileList>(path).then(setList);
  useEffect(() => {
    void api<ProfileList>(path).then(setList).catch(failure => setError(failure.message));
  }, []);
  async function activate(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(path + "/" + id + "/activate", "POST", {});
      window.location.assign("/app");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not switch profiles.");
      setBusy(false);
    }
  }
  async function save() {
    if (!editing || !name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (editing === "new") {
        await api(path, "POST", { name });
        window.location.assign("/app");
        return;
      }
      const result = await api<{ user: User }>(path + "/" + editing, "PATCH", { name });
      if (user?.id === editing) useSession.setState({ user: result.user });
      await reload();
      setEditing(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the profile.");
    }
    setBusy(false);
  }
  return (
    <Modal title="Local profiles" onClose={onClose}>
      <p>Each profile keeps its own warehouses on this computer.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!list && !error && <p role="status">Loading profiles…</p>}
      <ul className="profile-list">
        {list?.profiles.map(profile => (
          <li key={profile.id}>
            <strong>{profile.name}</strong>
            {profile.id === list.activeId ? <span>Active</span> :
              <button className="button small secondary" aria-label={"Switch to " + profile.name} disabled={busy}
                onClick={() => void activate(profile.id)}>Switch</button>}
            <button className="button small secondary" aria-label={"Rename " + profile.name} disabled={busy}
              onClick={() => { setName(profile.name); setEditing(profile.id); }}>Rename</button>
          </li>
        ))}
      </ul>
      {editing ? (
        <form onSubmit={event => { event.preventDefault(); void save(); }}>
          <label>Profile name<input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
          <div className="actions">
            <button className="button small secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
            <button className="button small" disabled={busy || !name.trim()}>{editing === "new" ? "Create and switch" : "Save name"}</button>
          </div>
        </form>
      ) : list && <button className="button small" disabled={busy} onClick={() => {
        const names = new Set(list.profiles.map(profile => profile.name.toLowerCase()));
        let number = 1;
        while (names.has("account " + number)) number++;
        setName("Account " + number);
        setEditing("new");
      }}>Add local profile</button>}
    </Modal>
  );
}
