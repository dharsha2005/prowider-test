"use client";
import { useState } from "react";
import { post, Badge } from "../../components/client";
const initial = {
  customer_name: "",
  mobile: "",
  city: "",
  service_id: "",
  description: "",
};
export default function RequestService() {
  const [form, setForm] = useState(initial),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(null),
    [error, setError] = useState("");
  const change = (e) =>
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  async function submit(e) {
    e.preventDefault();
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const r = await post("enquiries", form);
      setResult(r);
      setForm(initial);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="request-layout">
      <section className="request-intro">
        <div className="section-kicker">CONNECT WITH SERVICE PROVIDERS</div>
        <h1>Find the right service provider.</h1>
        <p className="intro-copy">
          Tell us what you need. We’ll automatically match your enquiry with
          eligible providers.
        </p>
        <div className="steps">
          <div>
            <span className="step-icon">1</span>
            <div>
              <strong>One simple request</strong>
              <p>Share your contact details and requirement.</p>
            </div>
          </div>
          <div>
            <span className="step-icon">2</span>
            <div>
              <strong>Automatic matching</strong>
              <p>
                We allocate eligible providers based on your selected service.
              </p>
            </div>
          </div>
          <div>
            <span className="step-icon">3</span>
            <div>
              <strong>Reliable allocation</strong>
              <p>
                If providers are unavailable, we retain your request for retry.
              </p>
            </div>
          </div>
        </div>
        <div className="privacy-note">
          <strong>Demo environment</strong>
          <p>Use sample contact details only.</p>
        </div>
      </section>
      <section className="card request-card">
        <div className="card-heading">
          <div>
            <h2>Request a service</h2>
            <p className="muted">
              Complete all the fields to submit your enquiry.
            </p>
          </div>
          <span className="service-icon" aria-hidden="true">
            ✦
          </span>
        </div>
        <form onSubmit={submit} className="form-grid">
          <div className="full-col">
            <label htmlFor="customer_name">Customer name</label>
            <input
              id="customer_name"
              name="customer_name"
              placeholder="Enter full name"
              value={form.customer_name}
              onChange={change}
              maxLength={120}
              required
            />
          </div>
          <div>
            <label htmlFor="mobile">Mobile number</label>
            <input
              id="mobile"
              type="tel"
              inputMode="numeric"
              name="mobile"
              placeholder="10-digit mobile number"
              value={form.mobile}
              onChange={change}
              maxLength={20}
              required
            />
          </div>
          <div>
            <label htmlFor="city">City</label>
            <input
              id="city"
              name="city"
              placeholder="Enter your city"
              value={form.city}
              onChange={change}
              maxLength={120}
              required
            />
          </div>
          <div className="full-col">
            <label htmlFor="service_id">Service type</label>
            <select
              id="service_id"
              name="service_id"
              value={form.service_id}
              onChange={change}
              required
            >
              <option value="">Select a service</option>
              {[1, 2, 3].map((i) => (
                <option key={i} value={i}>
                  Service {i}
                </option>
              ))}
            </select>
          </div>
          <div className="full-col">
            <label htmlFor="description">What do you need?</label>
            <textarea
              id="description"
              name="description"
              placeholder="Describe the service you need…"
              value={form.description}
              onChange={change}
              rows={4}
              aria-describedby="counter"
              maxLength={2000}
              required
            />
            <small id="counter">{form.description.length} / 2,000</small>
          </div>
          {error && (
            <div className="alert error full-col" role="alert">
              {error}
            </div>
          )}
          {result && (
            <div
              className={
                "alert full-col " +
                (result.status === "allocated" ? "success" : "warning")
              }
              role="status"
            >
              <strong>Enquiry #{result.id} saved. </strong>
              <Badge status={result.status} />
              <p>
                {result.status === "allocated"
                  ? "Your enquiry was assigned to three providers."
                  : "Your enquiry is pending. " + result.reason}
              </p>
            </div>
          )}
          <button className="primary full-col" disabled={busy}>
            {busy ? "Submitting enquiry…" : "Submit enquiry"}
          </button>
        </form>
        <p className="fine-print">
          The same mobile number can request different services, but only once
          per service.
        </p>
      </section>
    </div>
  );
}
