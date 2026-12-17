import type { WireResponse } from '../../../../../vendor/base/integrations';
import { providerSend } from '../channels/provider';

/** Opening a DM posts nothing. Preserve Slack's cooldown even when the 429 has no JSON body. */
export async function openDirectChannel(
  headers: Record<string, string>,
  user: string,
): Promise<string | WireResponse> {
  try {
    const opened = await providerSend({
      url: 'https://slack.com/api/conversations.open',
      headers,
      body: JSON.stringify({ users: user }),
    });
    if (opened.status !== 429) {
      const value = JSON.parse(opened.body);
      const channel = value?.channel?.id;
      if (
        opened.status === 200 &&
        value.ok === true &&
        typeof channel === 'string' &&
        /^D[A-Z0-9]{2,30}$/.test(channel)
      ) {
        return channel;
      }
    }
    return { ...opened, headers: { ...opened.headers, 'vector-dm-stage': 'open' } };
  } catch {
    return { status: 409, headers: { 'vector-dm-refusal': 'open_unknown' }, body: '' };
  }
}
