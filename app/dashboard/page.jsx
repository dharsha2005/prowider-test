"use client";
import { useEffect, useState } from "react";
import {
  AccessGate,
  api,
  formatDate,
  Badge,
  Empty,
} from "../../components/client";
export default function DashboardPage() {
  return (
    <AccessGate>
      {({ onExpired }) => <Dashboard onExpired={onExpired} />}
    </AccessGate>
  );
}
function Dashboard({ onExpired }) {
  const [provider, setProvider] = useState(1),
    [search, setSearch] = useState(""),
    [service, setService] = useState("0"),
    [page, setPage] = useState(1),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [updated, setUpdated] = useState(null);
  useEffect(() => {
    let active = true;
    let controller = null;
    async function load() {
      if (controller || document.hidden) return;
      controller = new AbortController();
      try {
        const q = new URLSearchParams({ provider, search, service, page });
        const result = await api("dashboard?" + q, {
          signal: controller.signal,
        });
        if (active) {
          const lastPage = Math.max(
            1,
            Math.ceil(result.count / result.pageSize),
          );
          if (page > lastPage) {
            setPage(lastPage);
            return;
          }
          setData({ ...result, requestedProvider: provider });
          setError("");
          setUpdated(new Date());
        }
      } catch (e) {
        if (active && e.name !== "AbortError") {
          setError(e.message);
          if (e.status === 401) onExpired();
        }
      } finally {
        controller = null;
      }
    }
    const initial = setTimeout(load, search ? 300 : 0);
    const timer = setInterval(load, 2500);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      clearTimeout(initial);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      controller?.abort();
    };
  }, [provider, search, service, page]);
  const selected = data?.providers.find((p) => p.id === provider);
  const changeProvider = (id) => {
    setProvider(id);
    setPage(1);
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="section-kicker">OPERATIONS OVERVIEW</span>
          <h1>Provider dashboard</h1>
          <p className="muted">
            Monitor lead assignments, quotas and provider activity.
          </p>
        </div>
        <div className="live-pill">
          {!error && <i className="live-dot" />}
          {error
            ? "Reconnecting…"
            : updated
              ? "Live · " +
                updated.toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })
              : "Connecting"}
        </div>
      </div>
      {error && <div className="alert error">{error}</div>}
      {!data ? (
        <div className="card empty">Loading provider data…</div>
      ) : (
        <>
          <div className="stats-grid">
            {[
              ["Total enquiries", data.summary.total, "All customer requests"],
              [
                "Allocated leads",
                data.summary.allocated,
                "Assigned to three providers",
              ],
              [
                "Pending allocation",
                data.summary.pending,
                "Awaiting eligible providers",
              ],
              [
                "Available quota",
                data.providers.reduce(
                  (s, p) =>
                    s +
                    (p.active && p.subscription_status === "active"
                      ? p.remaining
                      : 0),
                  0,
                ),
                "Across active providers",
              ],
            ].map(([label, value, detail]) => (
              <div className="card stat" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>{detail}</small>
              </div>
            ))}
          </div>
          <div className="section-heading">
            <div>
              <h2>Service providers</h2>
              <p className="muted">
                Select a provider to inspect their received leads.
              </p>
            </div>
            <span className="subtle">{data.providers.length} providers</span>
          </div>
          <div className="provider-grid">
            {data.providers.map((p) => (
              <button
                key={p.id}
                onClick={() => changeProvider(p.id)}
                className={
                  "card provider-card " + (provider === p.id ? "selected" : "")
                }
                aria-pressed={provider === p.id}
              >
                <div className="provider-top">
                  <span className="avatar">P{p.id}</span>
                  <div>
                    <strong>{p.name}</strong>
                    <div className="tags">
                      {p.services.map((s) => (
                        <span key={s}>{s}</span>
                      ))}
                    </div>
                  </div>
                  <Badge
                    status={
                      p.active && p.subscription_status === "active"
                        ? "active"
                        : "inactive"
                    }
                  />
                </div>
                <div className="quota-line">
                  <span>Current quota usage</span>
                  <strong>
                    {p.quota_used} / {p.monthly_quota}
                  </strong>
                </div>
                <div className="progress">
                  <div
                    style={{
                      width:
                        (p.monthly_quota > 0
                          ? Math.min(
                              100,
                              (p.quota_used / p.monthly_quota) * 100,
                            )
                          : 0) + "%",
                      background:
                        p.remaining === 0 ? "var(--red)" : "var(--blue)",
                    }}
                  />
                </div>
                <div className="provider-footer">
                  <div>
                    <span>Total received</span>
                    <strong>{p.total_received}</strong>
                  </div>
                  <div>
                    <span>Remaining</span>
                    <strong>{p.remaining}</strong>
                  </div>
                </div>
              </button>
            ))}
          </div>
          {data.requestedProvider !== provider ? (
            <div className="card" role="status">
              Loading selected provider…
            </div>
          ) : (
            <section className="card lead-panel">
              <div className="section-heading">
                <div>
                  <h2>{selected?.name} · Received leads</h2>
                  <p className="muted">
                    {data.count} matching lead{data.count !== 1 ? "s" : ""} ·
                    Automatically refreshed every 2.5 seconds
                  </p>
                </div>
              </div>
              <div className="filters">
                <div className="search-wrap">
                  <label className="sr-only" htmlFor="lead-search">
                    Search leads
                  </label>
                  <input
                    id="lead-search"
                    placeholder="Search name, mobile, city, description…"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                <label className="sr-only" htmlFor="service-filter">
                  Service filter
                </label>
                <select
                  id="service-filter"
                  value={service}
                  onChange={(e) => {
                    setService(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="0">All services</option>
                  {[1, 2, 3].map((i) => (
                    <option key={i} value={i}>
                      Service {i}
                    </option>
                  ))}
                </select>
              </div>
              {data.leads.length === 0 ? (
                <Empty>
                  No matching assigned leads.{" "}
                  {(search || service !== "0") && (
                    <button
                      className="link-button"
                      onClick={() => {
                        setSearch("");
                        setService("0");
                        setPage(1);
                      }}
                    >
                      Clear filters
                    </button>
                  )}
                </Empty>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Mobile</th>
                        <th>City</th>
                        <th>Service</th>
                        <th>Requirement</th>
                        <th>Received</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.leads.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <strong>{l.customer_name}</strong>
                          </td>
                          <td>{l.mobile}</td>
                          <td>{l.city}</td>
                          <td>
                            <span className="tag">Service {l.service_id}</span>
                          </td>
                          <td className="description-cell">{l.description}</td>
                          <td className="date-cell">
                            {formatDate(l.received_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="pagination">
                <span>
                  Page {page} of{" "}
                  {Math.max(1, Math.ceil(data.count / data.pageSize))}
                </span>
                <div>
                  <button
                    className="secondary"
                    disabled={page === 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </button>
                  <button
                    className="secondary"
                    disabled={page >= Math.ceil(data.count / data.pageSize)}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
