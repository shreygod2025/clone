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
    #controls { display: none; align-items: center; justify-content: center; gap: 16px; padding: 6px 8px 12px; color: #e2e8f0; font-size: 13px; }
    #controls button { border: 1px solid #475569; border-radius: 8px; background: #1e293b; color: #fff; padding: 8px 14px; font-size: 13px; }
    #controls button:disabled { opacity: .4; }
    #pages { display: flex; flex-direction: column; align-items: center; }
    canvas { width: 100%; max-width: 900px; height: auto; background: #ffffff; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.35); }
  </style>
  <script src="${useLocalScripts ? './oll_pdf.min.js' : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'}" onerror="this.onerror=null;this.src='https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'"></script>
  <script src="${useLocalScripts ? './oll_pdf.worker.min.js' : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'}" onerror="this.onerror=null;this.src='https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'"></script>
</head>
<body>
  <div id="status">Loading PDF...</div>
  <div id="controls"><button id="previous" type="button">Previous</button><span id="page-count"></span><button id="next" type="button">Next</button></div>
  <div id="pages"></div>
  <script>
    (function () {
      var chunks = [];
      var rendered = false;
      var pdfDocument = null;
      var currentPage = 1;
      var renderTask = null;
      var canvas = null;

      function renderPage(pageNumber) {
        if (!pdfDocument || pageNumber < 1 || pageNumber > pdfDocument.numPages) return;
        if (renderTask) {
          renderTask.cancel();
          renderTask = null;
        }

        currentPage = pageNumber;
        var statusEl = document.getElementById('status');
        var pageCountEl = document.getElementById('page-count');
        var previousButton = document.getElementById('previous');
        var nextButton = document.getElementById('next');
        previousButton.disabled = pageNumber <= 1;
        nextButton.disabled = pageNumber >= pdfDocument.numPages;
        pageCountEl.innerText = pageNumber + ' / ' + pdfDocument.numPages;
        statusEl.innerText = 'Rendering page ' + pageNumber + ' of ' + pdfDocument.numPages + '...';

        if (!canvas) {
          canvas = document.createElement('canvas');
          document.getElementById('pages').appendChild(canvas);
        } else {
          // Release the previous page's backing bitmap before allocating the next one.
          canvas.width = 0;
          canvas.height = 0;
        }

        pdfDocument.getPage(pageNumber).then(function (page) {
          if (currentPage !== pageNumber) return;
          var baseViewport = page.getViewport({ scale: 1 });
          var targetWidth = Math.min(window.innerWidth || 360, 900);
          var scale = Math.max(0.85, Math.min(1.25, targetWidth / (baseViewport.width || 600)));
          var viewport = page.getViewport({ scale: scale });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          var task = page.render({
            canvasContext: canvas.getContext('2d', { alpha: false }),
            viewport: viewport
          });
          renderTask = task;
          task.promise.then(function () {
            if (renderTask !== task) return;
            renderTask = null;
            page.cleanup();
            statusEl.innerText = pdfDocument.numPages + (pdfDocument.numPages === 1 ? ' page' : ' pages');
          }).catch(function (e) {
            if (e && e.name === 'RenderingCancelledException') return;
            post('PDF_ERR:' + (e && e.message ? e.message : 'Page render failed'));
          });
        }).catch(function (e) {
          if (e && e.name === 'RenderingCancelledException') return;
          post('PDF_ERR:' + (e && e.message ? e.message : 'Page load failed'));
        });
      }

      document.getElementById('previous').addEventListener('click', function () {
        renderPage(currentPage - 1);
      });
      document.getElementById('next').addEventListener('click', function () {
        renderPage(currentPage + 1);
      });

      function post(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(msg);
        }
      }

      function renderPdfBytes(uint8) {
        if (rendered) return;
        rendered = true;
        var statusEl = document.getElementById('status');
        if (!window.pdfjsLib) {
          statusEl.innerText = 'PDF viewer library unavailable offline.';
          post('PDF_ERR:PDF.js library failed to load');
          return;
        }
        // Notice: pdf.worker.min.js is loaded directly in page via globalThis.pdfjsWorker,
        // so do NOT set workerSrc to an https:// URL (avoids Worker SecurityError).
        window.pdfjsLib.getDocument({ data: uint8, disableAutoFetch: true, disableStream: true }).promise.then(function (pdf) {
          pdfDocument = pdf;
          document.getElementById('controls').style.display = 'flex';
          renderPage(1);
        }).catch(function (err) {
          statusEl.innerText = 'Could not parse PDF: ' + (err && err.message ? err.message : 'Invalid file');
          post('PDF_ERR:' + (err && err.message ? err.message : 'Parse error'));
        });
      }

      window.__resetPdf = function () {
        chunks = [];
        rendered = false;
        if (renderTask) renderTask.cancel();
        renderTask = null;
        pdfDocument = null;
        currentPage = 1;
        canvas = null;
        document.getElementById('pages').innerHTML = '';
        document.getElementById('controls').style.display = 'none';
        document.getElementById('page-count').innerText = '';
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

      post('WEBVIEW_READY');
    })();
  </script>
</body>
</html>`;

export async function prewarmPdfAssets() {
  if (!FileSystem?.cacheDirectory || !FileSystem?.downloadAsync) {
    return null;
  }
  if (assetPrepPromise) return assetPrepPromise;

  assetPrepPromise = (async () => {
    try {
      const jsPath = `${FileSystem.cacheDirectory}oll_pdf.min.js`;
      const workerPath = `${FileSystem.cacheDirectory}oll_pdf.worker.min.js`;
      const [okJs, okWorker] = await Promise.all([
        downloadFirstWorking(PDF_JS_SOURCES, jsPath),
        downloadFirstWorking(PDF_WORKER_SOURCES, workerPath),
      ]);

      const useLocal = Boolean(okJs && okWorker);
      return { useLocal };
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
      const prepared = pdfLocalUri ? await prewarmPdfAssets() : null;
      if (!active) return;

      // Load the viewer as WebView HTML and stream the PDF bytes through the bridge.
      // Navigating the WebView to a file:// HTML URL is blocked on some Android builds.
      const useLocalScripts = Boolean(prepared?.useLocal);
      setViewerSource({
        html: BUILD_VIEWER_HTML(useLocalScripts),
        baseUrl: useLocalScripts ? FileSystem.cacheDirectory : 'https://cdnjs.cloudflare.com/',
        localScripts: useLocalScripts,
      });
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

  const switchToRemoteScripts = () => {
    setErrorReason('');
    setWebViewReady(false);
    injectedBase64Ref.current = false;
    setViewerSource({
      html: BUILD_VIEWER_HTML(false),
      baseUrl: 'https://cdnjs.cloudflare.com/',
      localScripts: false,
    });
  };

  useEffect(() => {
    if (viewerSource && webViewReady) {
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
        source={{ html: viewerSource.html, baseUrl: viewerSource.baseUrl }}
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
            if (viewerSource.localScripts && msg.includes('PDF.js library failed to load')) {
              switchToRemoteScripts();
            } else {
              setErrorReason(msg.slice(8) || 'Inline PDF preview unavailable.');
            }
          }
        }}
        onError={() => {
          if (viewerSource.localScripts) {
            switchToRemoteScripts();
          } else {
            setErrorReason('WebView failed to display PDF preview.');
          }
        }}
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
