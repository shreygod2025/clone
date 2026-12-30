// Grade-wise kit unboxing video IDs (from playlist PLAIqY5h1d-Pk) and OLL Shop product routes.
// Video IDs are rendered inside an embedded privacy-enhanced player modal without exposing external watch links.

export const GRADE_KIT_CATALOG = {
  'Grade 1': {
    videoId: 'rIcL1VijubA',
    shopPath: '/shop/product/grade-1-robotics-kit-064f3143',
  },
  'Grade 2': {
    videoId: 'abdQiYmmftA',
    shopPath: '/shop/product/grade-2-robotics-kit-8cf77629',
  },
  'Grade 3': {
    videoId: 'PIs0YZ2Zjhc',
    shopPath: '/shop/product/grade-3-robotics-kit-c2626029',
  },
  'Grade 4': {
    videoId: 'V2T_lj2xv_U',
    shopPath: '/shop/product/grade-4-robotics-kit-73c6e0a9',
  },
  'Grade 5': {
    videoId: '5HWidwZJ1qU',
    shopPath: '/shop/product/grade-5-robotics-kit-52938bcc',
  },
  'Grade 6': {
    videoId: '5Mao7P7uDo4',
    shopPath: '/shop/product/grade-6-robotics-kit-e87fac4b',
  },
  'Grade 7': {
    videoId: '9ELvADOnFPQ',
    shopPath: '/shop/product/grade-7-robotics-kit-18f7309b',
  },
  'Grade 8': {
    videoId: 'djpcso9YWmg',
    shopPath: '/shop/product/grade-8-robotics-kit-2bc67b55',
  },
  'Grade 9': {
    videoId: '5mWJ0gASR-w',
    shopPath: '/shop/product/grade-9-rob-kit-015822df',
  },
  'Grade 10': {
    videoId: 'ML5kuARGpl4',
    shopPath: '/shop/product/grade-10-rob-kit-e827d17b',
  },
};

const EMBED_HOST = ['https://www.', 'youtube-nocookie', '.com/embed/'].join('');

export function getKitVideoEmbedUrl(videoId, { autoplay = true } = {}) {
  if (!videoId) return '';
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    autoplay: autoplay ? '1' : '0',
  });
  return `${EMBED_HOST}${encodeURIComponent(videoId)}?${params.toString()}`;
}
