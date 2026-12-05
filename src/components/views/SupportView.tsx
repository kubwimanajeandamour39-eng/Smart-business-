import React, { useEffect, useState } from 'react';
import { LifeBuoy, Mail, Phone, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { formatDateTime, t } from '../../i18n/translations.ts';
import { apiRequest } from '../../lib/api.ts';

export const OFFICIAL_SUPPORT = {
  title: 'SMART BUSINESS SUPPORT',
  email: 'smartbusinessgobal@gmail.com',
  phone: '0791790128',
} as const;

export function SupportView({
  businessSlug,
  timezone = 'Africa/Kigali',
}: {
  businessSlug?: string;
  timezone?: string;
}) {
  const { language } = useAuth();
  const [tickets, setTickets] = useState<any[]>([]);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState('');
  const [screenshotName, setScreenshotName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdTicket, setCreatedTicket] = useState<any>(null);

  const loadTickets = async () => {
    try {
      const qs = businessSlug ? `?businessSlug=${encodeURIComponent(businessSlug)}` : '';
      const res = await apiRequest(`/api/support/tickets${qs}`);
      setTickets(res.tickets || []);
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadTickets();
  }, [businessSlug]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setScreenshotDataUrl('');
      setScreenshotName('');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError(language === 'rw' ? 'Ifoto ntigomba kurenza 3MB.' : 'Screenshot must be under 3MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotDataUrl(reader.result);
        setScreenshotName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setCreatedTicket(null);
    setBusy(true);
    try {
      const res = await apiRequest('/api/support/tickets', {
        method: 'POST',
        body: {
          subject,
          description,
          businessSlug: businessSlug || '',
          screenshotDataUrl,
        },
      });
      setCreatedTicket(res.ticket);
      setSubject('');
      setDescription('');
      setScreenshotDataUrl('');
      setScreenshotName('');
      loadTickets();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Official Smart Business Support Contact Details (Platform Admin Details - Read-Only) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-teal-800">
            <LifeBuoy className="w-5 h-5 shrink-0" />
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-900">
              {OFFICIAL_SUPPORT.title}
            </h1>
          </div>
          <p className="text-xs text-slate-600 max-w-xl">
            {language === 'rw'
              ? 'Amakuru y’ubufasha bwa SMART BUSINESS ku bibazo bya tekiniki cyangwa ubusabe bw’ubufasha.'
              : 'Official SMART BUSINESS platform support contacts for technical assistance and issue reporting.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs">
          <a
            href={`mailto:${OFFICIAL_SUPPORT.email}`}
            className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-900 font-medium"
          >
            <Mail className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Email: {OFFICIAL_SUPPORT.email}</span>
          </a>
          <a
            href={`tel:${OFFICIAL_SUPPORT.phone}`}
            className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-900 font-medium font-mono"
          >
            <Phone className="w-4 h-4 text-teal-700 shrink-0" />
            <span>Telephone: {OFFICIAL_SUPPORT.phone}</span>
          </a>
        </div>
      </div>

      {/* Contact Support / Report Technical Problem Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="font-display text-base font-bold text-slate-900">{t(language, 'contactSupport')}</h2>

        {error && <div className="p-3 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md">{error}</div>}
        {createdTicket && (
          <div className="p-4 text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg space-y-1">
            <div className="font-semibold">{t(language, 'supportConfirmMsg')}</div>
            <div className="font-mono">
              {t(language, 'ticketNumber')}: {createdTicket.ticket_number} · {t(language, 'submittedAt')}:{' '}
              {formatDateTime(createdTicket.created_at, timezone)}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {language === 'rw' ? 'Umutwe w’Ikibazo' : 'Subject'}
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={language === 'rw' ? 'Urugero: Ikibazo cyo gucapa inyemezabuguzi' : 'Example: Receipt printing question'}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t(language, 'screenshotOptional')}</label>
            <label className="flex items-center gap-2 px-3 py-2 text-xs border border-slate-300 rounded-md bg-slate-50 hover:bg-slate-100 cursor-pointer">
              <Upload className="w-4 h-4 text-slate-500 shrink-0" />
              <span className="truncate text-slate-700">
                {screenshotName || (language === 'rw' ? 'Hitamo ifoto (PNG/JPG)' : 'Attach screenshot (PNG/JPG)')}
              </span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} className="hidden" />
            </label>
          </div>
        </div>

        <div className="text-xs">
          <label className="block font-semibold text-slate-700 mb-1">{t(language, 'problemDescription')}</label>
          <textarea
            required
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={
              language === 'rw'
                ? 'Sobanura ikibazo cya tekiniki wahuye nacyo...'
                : 'Describe the technical issue you encountered...'
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 text-xs font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
        >
          {busy ? t(language, 'loading') : t(language, 'submitSupportRequest')}
        </button>
      </form>

      {/* Support History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-slate-900">{t(language, 'supportHistory')}</h3>
          <span className="text-xs font-mono text-slate-500">{tickets.length}</span>
        </div>
        {tickets.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">{t(language, 'noData')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{t(language, 'ticketNumber')}</th>
                  <th className="px-4 py-2.5 font-semibold">{t(language, 'submittedAt')}</th>
                  <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Ikibazo' : 'Issue'}</th>
                  <th className="px-4 py-2.5 font-semibold">{language === 'rw' ? 'Ifoto' : 'Attachment'}</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tickets.map((tk) => (
                  <tr key={tk.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">
                      {tk.ticket_number}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(tk.created_at, timezone)}
                    </td>
                    <td className="px-4 py-2.5">
                      {tk.subject && <div className="font-semibold text-slate-900">{tk.subject}</div>}
                      <div className="text-slate-600">{tk.description}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {tk.screenshot_url ? (
                        <a
                          href={tk.screenshot_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-700 hover:underline font-medium"
                        >
                          {language === 'rw' ? 'Reba Ifoto' : 'View Image'}
                        </a>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-700">{tk.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
