export async function loadImageSet(loader, urls, fallback) {
  const results = await Promise.allSettled(urls.map((url) => loader.loadAsync(url)));
  return results.map((result, index) => result.status === 'fulfilled'
    ? result.value
    : fallback(urls[index], index, result.reason));
}
