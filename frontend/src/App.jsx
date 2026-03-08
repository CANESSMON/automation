// App.js - Simple React dashboard: Login, Audit form, Reports list, Download btn
// Uses Axios for API calls; jsPDF for client-side preview if needed (but download via backend)

import React, { useState, useEffect } from 'react';
import axios from 'axios';

const API_BASE = 'http://localhost:5000'; // Change to prod URL later

function App() {
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [reports, setReports] = useState([]);
  const [vendor, setVendor] = useState('');
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const api = axios.create({ baseURL: API_BASE });
  if (token) api.defaults.headers.common['Authorization'] = `Bearer ${token}`;

  useEffect(() => {
    if (token) fetchReports();
  }, [token]);

  const fetchReports = async () => {
    try {
      const { data } = await api.get('/reports');
      setReports(data);
    } catch (err) {
      console.error('Fetch reports err:', err);
    }
  };

  const login = async () => {
    try {
      const { data } = await api.post('/login', { email, password });
      setToken(data.token);
      localStorage.setItem('token', data.token);
    } catch (err) {
      alert('Login failed');
    }
  };

  const runAudit = async () => {
    if (!vendor) return alert('Enter vendor URL');
    setLoading(true);
    try {
      const { data } = await api.post('/audit', { vendor });
      alert(`Audit complete! Score: ${data.score}`);
      fetchReports(); // Refresh list
      setVendor('');
    } catch (err) {
      alert(`Audit failed: ${err.response?.data?.msg || err.message}`);
    }
    setLoading(false);
  };

  const downloadReport = (id) => {
    window.open(`${API_BASE}/report/${id}/download`, '_blank');
  };

  if (!token) {
    return (
      <div style={{ padding: '20px', textAlign: 'center' }}>
        <h2>VendorShield Login (MVP)</h2>
        <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
        <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
        <button onClick={login}>Login</button>
        <p>Use test@vendorshield.com / pass</p>
      </div>
    );
  }

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto' }}>
      <h1>VendorShield Dashboard</h1>
      <button onClick={() => { localStorage.removeItem('token'); setToken(null); }}>Logout</button>

      {/* Audit Form */}
      <section style={{ margin: '20px 0', padding: '10px', border: '1px solid #ccc' }}>
        <h3>Run New Audit</h3>
        <input
          placeholder="Vendor URL (e.g., shopify.com)"
          value={vendor}
          onChange={e => setVendor(e.target.value)}
          style={{ width: '300px', marginRight: '10px' }}
        />
        <button onClick={runAudit} disabled={loading}>
          {loading ? 'Auditing...' : 'Start Audit'}
        </button>
      </section>

      {/* Reports List (View) */}
      <section>
        <h3>Saved Reports ({reports.length})</h3>
        {reports.length === 0 ? (
          <p>No reports yet—run an audit!</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {reports.map(report => (
              <li key={report.id} style={{ margin: '10px 0', padding: '10px', border: '1px solid #ddd' }}>
                <strong>{report.vendor}</strong> - Score: {report.score}/10 ({report.date})<br />
                Risks: {report.risks.join(', ') || 'None'}<br />
                <button onClick={() => downloadReport(report.id)}>Download PDF</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default App;