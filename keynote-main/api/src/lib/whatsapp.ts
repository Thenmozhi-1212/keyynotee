// Sending through the WhatsApp Business Cloud API (Meta). Set in the environment:
//   WHATSAPP_TOKEN            a permanent access token for the WhatsApp Business account
//   WHATSAPP_PHONE_NUMBER_ID  the id of the sending number
//   WHATSAPP_TEMPLATES        our template key → the Meta-approved template name, e.g.
//                             invite=w2f_invite,pass=w2f_pass,remind=w2f_reminder,thanks=w2f_thanks
//   WHATSAPP_LANGUAGE         the templates' language code (default en)
// WhatsApp only lets a business message someone first with an approved template. The template's
// body takes the values {{1}} = first name, {{2}} = event date, {{3}} = link, in that order.
// A message with no approved template is sent as plain text, which WhatsApp delivers only to
// people who wrote to the business in the last 24 hours.
import type { MessageSender, OutgoingMessage } from '../modules/messages';

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  templates: Record<string, string>;
  language: string;
  apiVersion?: string;
}

export function whatsAppConfigFromEnv(env = process.env): WhatsAppConfig | null {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return null;
  const templates = Object.fromEntries(
    (env.WHATSAPP_TEMPLATES ?? '')
      .split(',')
      .map((p) => p.split('=').map((x) => x.trim()))
      .filter(([k, v]) => k && v),
  );
  return { token: env.WHATSAPP_TOKEN, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID, templates, language: env.WHATSAPP_LANGUAGE ?? 'en' };
}

/** "+91 98765 43210" → "919876543210". Numbers without a country code are taken as Indian. */
export function toWhatsAppNumber(phone: string): string | null {
  let d = phone.replace(/\D/g, '');
  if (d.length === 10) d = '91' + d;
  if (d.startsWith('0')) d = '91' + d.replace(/^0+/, '');
  return d.length >= 11 && d.length <= 15 ? d : null;
}

export class WhatsAppSender implements MessageSender {
  private cfg: WhatsAppConfig;
  private fetchFn: typeof fetch;
  constructor(cfg: WhatsAppConfig, fetchFn: typeof fetch = fetch) {
    this.cfg = cfg;
    this.fetchFn = fetchFn;
  }

  /** The request body for one message: an approved template if we have one, else plain text. */
  body(m: OutgoingMessage) {
    const to = toWhatsAppNumber(m.to);
    if (!to) throw new Error('Not a mobile number WhatsApp can reach');
    const template = this.cfg.templates[m.templateKey];
    if (template) {
      return {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: template,
          language: { code: this.cfg.language },
          components: [{ type: 'body', parameters: [m.fields.name, m.fields.date, m.fields.link].filter((v) => v !== undefined && v !== '').map((text) => ({ type: 'text', text })) }],
        },
      };
    }
    return { messaging_product: 'whatsapp', to, type: 'text', text: { body: m.text, preview_url: false } };
  }

  async send(m: OutgoingMessage) {
    if (m.channel !== 'whatsapp') throw new Error(`No ${m.channel} provider is set up`);
    const res = await this.fetchFn(`https://graph.facebook.com/${this.cfg.apiVersion ?? 'v21.0'}/${this.cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(this.body(m)),
    });
    const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !data.messages?.[0]?.id) throw new Error(`WhatsApp: ${data.error?.message ?? `error ${res.status}`}`.slice(0, 300));
    return { providerId: data.messages[0].id };
  }
}
