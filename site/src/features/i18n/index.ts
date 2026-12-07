export type Lang = 'ko' | 'en';

export const LANGS: readonly Lang[] = ['ko', 'en'] as const;

export const UI_COPY = {
  ko: {
    siteTitle: 'tgyu-lee',
    siteDescription: 'tgyu-lee 기술 블로그',
    home: '홈',
    blog: '블로그',
    about: 'About',
    series: '연재',
    latest: '최근 글',
    all: '전체',
    searchPlaceholder: '검색…',
    sortNewest: '최신순',
    sortOldest: '오래된순',
    sortShortest: '짧은 읽기순',
    sortTitle: '제목순',
    more: '더보기',
    less: '접기',
    clear: '초기화',
    noPostsYet: '아직 작성된 글이 없습니다.',
    emptyHomeNotice: '첫 번째 글이 올라오면 여기에 표시됩니다.',
    noResults: '일치하는 글이 없습니다.',
    cmdNoResults: '결과 없음',
    backHome: '홈',
    backBlog: '블로그',
    toc: '목차',
    langKo: '한국어',
    langEn: 'English',
    darkMode: '다크 모드',
    lightMode: '라이트 모드',
    prevPage: '이전 페이지',
    nextPage: '다음 페이지',
    missingTranslation: '이 글의 한국어 버전은 아직 준비되지 않았습니다.',
  },
  en: {
    siteTitle: 'tgyu-lee',
    siteDescription: 'tgyu-lee Tech Blog',
    home: 'Home',
    blog: 'Blog',
    about: 'About',
    series: 'Series',
    latest: 'Latest',
    all: 'All',
    searchPlaceholder: 'Search…',
    sortNewest: 'Newest',
    sortOldest: 'Oldest',
    sortShortest: 'Shortest',
    sortTitle: 'Title',
    more: 'more',
    less: 'Less',
    clear: 'Reset',
    noPostsYet: 'No posts published yet.',
    emptyHomeNotice: 'Published posts will appear here.',
    noResults: 'No matching posts.',
    cmdNoResults: 'No results',
    backHome: 'Home',
    backBlog: 'Blog',
    toc: 'On this page',
    langKo: '한국어',
    langEn: 'English',
    darkMode: 'Dark Mode',
    lightMode: 'Light Mode',
    prevPage: 'Previous page',
    nextPage: 'Next page',
    missingTranslation: 'The English edition of this post is not available yet.',
  },
} as const;

export function getCopy(lang: Lang) {
  return UI_COPY[lang];
}

export function isLang(value: string | undefined): value is Lang {
  return value === 'ko' || value === 'en';
}

export function otherLang(lang: Lang): Lang {
  return lang === 'ko' ? 'en' : 'ko';
}

export function localePath(lang: Lang, subPath = ''): string {
  const clean = subPath.replace(/^\/+/, '');
  if (lang === 'ko') {
    return clean ? `/${clean}` : '/';
  }
  return clean ? `/en/${clean}` : '/en/';
}

export function swapLocaleInPath(pathname: string, target: Lang): string {
  const withoutEn = pathname.replace(/^\/en(?=\/|$)/, '') || '/';
  const normalized = withoutEn.startsWith('/') ? withoutEn : `/${withoutEn}`;
  if (target === 'ko') {
    return normalized;
  }
  return normalized === '/' ? '/en/' : `/en${normalized}`;
}
