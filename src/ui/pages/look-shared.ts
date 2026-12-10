import type * as Page from './look';

export const { applyLook, blocks, currentLook, keepAsset, onMediaFailed, placeBlocks } = (window as unknown as { aurumPage: typeof Page }).aurumPage;
