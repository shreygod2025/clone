import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';

let WebViewComponent = null;
let FileSystem = null;
try {
  WebViewComponent = require('react-native-webview').WebView;
} catch {
  WebViewComponent = null;
}
try {
  FileSystem = require('expo-file-system/legacy');
} catch {
  FileSystem = null;
}

const PDF_JS_SOURCES = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
];
const PDF_WORKER_SOURCES = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
];

let assetPrepPromise = null;

async function downloadFirstWorking(urls, destPath) {
  if (FileSystem?.getInfoAsync) {
    const info = await FileSystem.getInfoAsync(destPath).catch(() => null);
    if (info?.exists && (info.size === undefined || info.size > 50000)) {
      return true;
    }
  }
  for (let i = 0; i < urls.length; i += 1) {
    try {
      const res = await FileSystem.downloadAsync(urls[i], destPath);
      if (res && res.status >= 200 && res.status < 300) {
        return true;
      }
    } catch {
      // Try mirror CDN
    }
  }
  return false;
}

const BUILD_VIEWER_HTML = (useLocalScripts) => `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0f172a; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 8px 6px 32px; }
    #status { color: #cbd5e1; font-size: 12px; text-align: center; padding: 10px 8px; }
    #pages { display: flex; flex-direction: column; align-items: center; gap: 10px; }
    canvas { width: 100%; max-width: 900px; height: auto; background: #ffffff; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.35); }
  </style>
  <script src="${useLocalScripts ? './oll_pdf.min.js' : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'}"></script>
  <script src="${useLocalScripts ? './oll_pdf.worker.min.js' : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'}"></script>
</head>
<body>
  <div id="status">Loading PDF...</div>
  <div id="pages"></div>
  <script>
    (function () {
      var chunks = [];
      var rendered = false;

      function post(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(msg);
        }
      }

      function renderPdfBytes(uint8) {
        if (rendered) return;
        rendered = true;
        var statusEl = document.getElementById('status');
        var container = document.getElementById('pages');
        if (!window.pdfjsLib) {
          statusEl.innerText = 'PDF viewer library unavailable offline.';
          post('PDF_ERR:PDF.js library failed to load');
          return;
        }
        // Notice: pdf.worker.min.js is loaded directly in page via globalThis.pdfjsWorker,
        // so do NOT set workerSrc to an https:// URL (avoids Worker SecurityError).
        window.pdfjsLib.getDocument({ data: uint8, disableAutoFetch: true, disableStream: true }).promise.then(function (pdf) {
          var total = pdf.numPages;
          statusEl.innerText = total + (total === 1 ? ' page' : ' pages');
          var renderPage = function (num) {
            if (num > total) {
              statusEl.innerText = total + (total === 1 ? ' page' : ' pages');
              return;
            }
            pdf.getPage(num).then(function (page) {
              var baseVp = page.getViewport({ scale: 1 });
              var targetWidth = Math.min((window.innerWidth || 360) * 1.4, 960);
              var scale = Math.max(1.1, Math.min(1.6, targetWidth / (baseVp.width || 600)));
              var viewport = page.getViewport({ scale: scale });
              var canvas = document.createElement('canvas');
              var ctx = canvas.getContext('2d', { alpha: false });
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              container.appendChild(canvas);
              page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
                if (num === 1 && total > 1) {
                  statusEl.innerText = total + ' pages (rendering ' + num + '/' + total + ')';
                }
                setTimeout(function () { renderPage(num + 1); }, 16);
              });
            }).catch(function (e) {
              post('PDF_ERR:' + (e && e.message ? e.message : 'Page render failed'));
            });
          };
          renderPage(1);
        }).catch(function (err) {
          statusEl.innerText = 'Could not parse PDF: ' + (err && err.message ? err.message : 'Invalid file');
          post('PDF_ERR:' + (err && err.message ? err.message : 'Parse error'));
        });
      }

      window.__resetPdf = function () {
        chunks = [];
        rendered = false;
        document.getElementById('pages').innerHTML = '';
        document.getElementById('status').innerText = 'Loading PDF...';
      };
      window.__pushPdfChunk = function (part) {
        chunks.push(part);
      };
      window.__startPdfRender = function () {
        try {
          var b64 = chunks.join('');
          chunks = [];
          var raw = atob(b64);
          var bytes = new Uint8Array(raw.length);
          for (var i = 0; i < raw.length; i++) {
            bytes[i] = raw.charCodeAt(i);
          }
          renderPdfBytes(bytes);
        } catch (e) {
          post('PDF_ERR:' + (e && e.message ? e.message : 'Decode failed'));
        }
      };

      // Try fast local file:// XHR read directly in Chromium when file query param is supplied
      try {
        var params = new URLSearchParams(window.location.search || '');
        var fileParam = params.get('file');
        if (fileParam && window.location.protocol === 'file:') {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', './' + fileParam, true);
          xhr.responseType = 'arraybuffer';
          xhr.onload = function () {
            if ((xhr.status === 200 || xhr.status === 0) && xhr.response && xhr.response.byteLength > 0) {
              renderPdfBytes(new Uint8Array(xhr.response));
            } else {
              post('NEED_BASE64');
            }
          };
          xhr.onerror = function () {
            post('NEED_BASE64');
          };
          xhr.send();
          return;
        }
      } catch (e) {}

      post('WEBVIEW_READY');
    })();
  </script>
</body>
</html>`;

export async function prewarmPdfAssets() {
  if (!FileSystem?.cacheDirectory || !FileSystem?.downloadAsync || !FileSystem?.writeAsStringAsync) {
    return null;
  }
  if (assetPrepPromise) return assetPrepPromise;

  assetPrepPromise = (async () => {
    try {
      const jsPath = `${FileSystem.cacheDirectory}oll_pdf.min.js`;
      const workerPath = `${FileSystem.cacheDirectory}oll_pdf.worker.min.js`;
      const htmlPath = `${FileSystem.cacheDirectory}oll_pdf_viewer.html`;

      const [okJs, okWorker] = await Promise.all([
        downloadFirstWorking(PDF_JS_SOURCES, jsPath),
        downloadFirstWorking(PDF_WORKER_SOURCES, workerPath),
      ]);

      const useLocal = Boolean(okJs && okWorker);
      await FileSystem.writeAsStringAsync(htmlPath, BUILD_VIEWER_HTML(useLocal));
      return { htmlPath, useLocal };
    } catch {
      return null;
    } finally {
      assetPrepPromise = null;
    }
  })();

  return assetPrepPromise;
}

export default function PdfViewer({ pdfLocalUri, pdfDataUrl, fileName, onOpenExternal }) {
  const webViewRef = useRef(null);
  const [viewerSource, setViewerSource] = useState(null);
  const [errorReason, setErrorReason] = useState('');
  const [webViewReady, setWebViewReady] = useState(false);
  const injectedBase64Ref = useRef(false);

  useEffect(() => {
    let active = true;
    setErrorReason('');
    setWebViewReady(false);
    injectedBase64Ref.current = false;

    if (!WebViewComponent) return undefined;

    (async () => {
      if (pdfLocalUri && FileSystem?.cacheDirectory) {
        const prepared = await prewarmPdfAssets();
        if (!active) return;
        if (prepared?.htmlPath && pdfLocalUri.startsWith(FileSystem.cacheDirectory)) {
          const relFile = pdfLocalUri.slice(FileSystem.cacheDirectory.length);
          setViewerSource({
            mode: 'file',
            uri: `${prepared.htmlPath}?file=${encodeURIComponent(relFile)}`,
          });
          return;
        }
      }
      if (active) {
        setViewerSource({ mode: 'html', html: BUILD_VIEWER_HTML(false) });
      }
    })();

    return () => {
      active = false;
    };
  }, [pdfLocalUri, pdfDataUrl]);

  const sendBase64Fallback = async () => {
    if (injectedBase64Ref.current || !webViewRef.current) return;
    injectedBase64Ref.current = true;
    try {
      let b64 = '';
      if (pdfDataUrl) {
        const idx = pdfDataUrl.indexOf(',');
        b64 = idx >= 0 ? pdfDataUrl.slice(idx + 1) : pdfDataUrl;
      } else if (pdfLocalUri && FileSystem?.readAsStringAsync) {
        b64 = await FileSystem.readAsStringAsync(pdfLocalUri, { encoding: 'base64' });
      }
      if (!b64) {
        setErrorReason('Could not read downloaded PDF file.');
        return;
      }
      webViewRef.current.injectJavaScript('window.__resetPdf && window.__resetPdf(); true;');
      const CHUNK = 160000;
      for (let i = 0; i < b64.length; i += CHUNK) {
        const slice = b64.slice(i, i + CHUNK);
        webViewRef.current.injectJavaScript(
          `window.__pushPdfChunk && window.__pushPdfChunk(${JSON.stringify(slice)}); true;`
        );
      }
      webViewRef.current.injectJavaScript('window.__startPdfRender && window.__startPdfRender(); true;');
    } catch (err) {
      setErrorReason(err?.message || 'PDF inline rendering failed.');
    }
  };

  useEffect(() => {
    if (viewerSource?.mode === 'html' && webViewReady) {
      sendBase64Fallback();
    }
  }, [viewerSource, webViewReady]);

  if (!WebViewComponent || (!pdfLocalUri && !pdfDataUrl) || errorReason) {
    return (
      <View style={styles.fallbackBox}>
        <Feather name="file-text" size={44} color="#DC2626" />
        <Text style={styles.fallbackTitle}>{fileName || 'PDF Document'}</Text>
        <Text style={styles.fallbackSub}>
          {errorReason || 'Preparing PDF preview...'}
        </Text>
        {onOpenExternal ? (
          <TouchableOpacity style={styles.fallbackBtn} onPress={onOpenExternal}>
            <Feather name="external-link" size={15} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text style={styles.fallbackBtnText}>Open in PDF App</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  if (!viewerSource) {
    return (
      <View style={styles.loadingOverlay}>
        <ActivityIndicator size="large" color="#FFFFFF" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebViewComponent
        ref={webViewRef}
        originWhitelist={['*']}
        source={
          viewerSource.mode === 'file'
            ? { uri: viewerSource.uri }
            : { html: viewerSource.html, baseUrl: 'https://cdnjs.cloudflare.com/' }
        }
        style={{ flex: 1, backgroundColor: '#0F172A' }}
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="always"
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        allowingReadAccessToURL={FileSystem?.cacheDirectory}
        cacheEnabled
        cacheMode="LOAD_CACHE_ELSE_NETWORK"
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color="#FFFFFF" />
          </View>
        )}
        onMessage={(e) => {
          const msg = String(e?.nativeEvent?.data || '');
          if (msg === 'WEBVIEW_READY') {
            setWebViewReady(true);
          } else if (msg === 'NEED_BASE64') {
            sendBase64Fallback();
          } else if (msg.startsWith('PDF_ERR:')) {
            setErrorReason(msg.slice(8) || 'Inline PDF preview unavailable.');
          }
        }}
        onError={() => setErrorReason('WebView failed to display PDF preview.')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  loadingOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F172A',
  },
  fallbackBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#F8FAFC',
  },
  fallbackTitle: {
    marginTop: 12,
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
  },
  fallbackSub: {
    marginTop: 6,
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    maxWidth: 290,
    lineHeight: 18,
  },
  fallbackBtn: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#182858',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  fallbackBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
});
