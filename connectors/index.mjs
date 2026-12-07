/**
 * connectors/index.mjs — Central registry of all 6 independent platform connectors
 */
import * as facebook from './facebook.mjs';
import * as zaloOa from './zalo_oa.mjs';
import * as zaloPersonal from './zalo_personal.mjs';
import * as tiktok from './tiktok.mjs';
import * as shopee from './shopee.mjs';
import * as website from './website.mjs';

export const CONNECTORS = {
  facebook,
  zalo_oa: zaloOa,
  zalo_personal: zaloPersonal,
  tiktok,
  shopee,
  website
};

export const PLATFORM_ORDER = ['facebook', 'zalo_oa', 'zalo_personal', 'tiktok', 'shopee', 'website'];

export const PLATFORM_LIST = PLATFORM_ORDER.map((id) => CONNECTORS[id].meta);

export function getConnector(channelId) {
  const key = String(channelId || 'zalo_oa').trim().toLowerCase();
  return CONNECTORS[key] || null;
}

export function getChannelPolicy(channelId) {
  const conn = getConnector(channelId);
  if (!conn) {
    return { allowExternalLinks: true, maxImages: 4, replyWindowHours: null, supportsEchoAutoMute: true };
  }
  return { ...conn.meta.rules };
}
