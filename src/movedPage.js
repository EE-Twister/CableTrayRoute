/**
 * An address that became part of another page: go there, and keep the project (after #) and any search (after ?), so
 * that bookmarks and links in old reports still open the right project. The page's own link says where.
 */
const link = document.getElementById('moved-page-link');
if (link) {
  const target = `${link.getAttribute('href')}${window.location.search}${window.location.hash}`;
  link.setAttribute('href', target);
  window.location.replace(target);
}
