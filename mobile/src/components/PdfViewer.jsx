import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';

let WebViewComponent = null;
try {
  WebViewComponent = require('react-native-webview').WebView;
} catch {
  WebViewComponent = null;
}

// Keep HTML small (<4 KB) and stream base64 chunks after load to avoid Android Binder 1MB HTML limit
// and load pdf.worker.min.js inline to avoid cross-origin Worker SecurityError on about:blank WebViews.
const PDF_VIEWER_HTML = `<!DOCTYPE html>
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
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"></script>
</head>
<body>
  <div id="status">Loading PDF viewer...</div>
  <div id="pages"></div>
  <script>
    (function () {
      var chunks = [];
      var started = false;
      window.__resetPdf = function () {
        chunks = [];
        started = false;
        document.getElementById('pages').innerHTML = '';
        document.getElementById('status').innerText = 'Loading PDF...';
      };
      window.__pushPdfChunk = function (part) {
        chunks.push(part);
      };
      window.__startPdfRender = function () {
        if (started) return;
        started = true;
        var statusEl = document.getElementById('status');
        var container = document.getElementById('pages');
        try {
          var b64 = chunks.join('');
          chunks = [];
          if (!b64) {
            statusEl.innerText = 'Empty PDF data.';
            return;
          }
          if (!window.pdfjsLib) {
            statusEl.innerText = 'PDF renderer unavailable offline.';
            if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDFJS_MISSING');
            return;
          }
          if (window.pdfjsLib.GlobalWorkerOptions) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          }
          var raw = atob(b64);
          var bytes = new Uint8Array(raw.length);
          for (var i = 0; i < raw.length; i++) {
            bytes[i] = raw.charCodeAt(i);
          }
          window.pdfjsLib.getDocument({ data: bytes, disableAutoFetch: true, disableStream: true }).promise.then(function (pdf) {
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
                    statusEl.innerText = total + ' pages (rendered ' + num + '/' + total + ')';
                  }
                  setTimeout(function () { renderPage(num + 1); }, 16);
                });
              });
            };
            renderPage(1);
          }).catch(function (err) {
            statusEl.innerText = 'PDF preview failed: ' + (err && err.message ? err.message : 'Error');
            if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDF_ERROR');
          });
        } catch (e) {
          statusEl.innerText = 'Error reading PDF.';
          if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDF_ERROR');
        }
      };
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage('WEBVIEW_READY');
      }
    })();
  </script>
</body>
</html>`;

export default function PdfViewer({ pdfDataUrl, fileName, onOpenExternal }) {
  const webViewRef = useRef(null);
  const [webViewReady, setWebViewReady] = useState(false);
  const [renderFailed, setRenderFailed] = useState(false);

  const base64Data = React.useMemo(() => {
    if (!pdfDataUrl) return '';
    const idx = pdfDataUrl.indexOf(',');
    return idx >= 0 ? pdfDataUrl.slice(idx + 1) : pdfDataUrl;
  }, [pdfDataUrl]);

  useEffect(() => {
    setRenderFailed(false);
  }, [pdfDataUrl]);

  useEffect(() => {
    if (!webViewReady || !base64Data || !webViewRef.current) return;

    const CHUNK_SIZE = 180000;
    try {
      webViewRef.current.injectJavaScript('window.__resetPdf && window.__resetPdf(); true;');
      for (let i = 0; i < base64Data.length; i += CHUNK_SIZE) {
        const slice = base64Data.slice(i, i + CHUNK_SIZE);
        webViewRef.current.injectJavaScript(
          `window.__pushPdfChunk && window.__pushPdfChunk(${JSON.stringify(slice)}); true;`
        );
      }
      webViewRef.current.injectJavaScript('window.__startPdfRender && window.__startPdfRender(); true;');
    } catch {
      setRenderFailed(true);
    }
  }, [webViewReady, base64Data]);

  if (!WebViewComponent || !base64Data || renderFailed) {
    return (
      <View style={styles.fallbackBox}>
        <Feather name="file-text" size={44} color="#DC2626" />
        <Text style={styles.fallbackTitle}>{fileName || 'PDF Document'}</Text>
        <Text style={styles.fallbackSub}>
          {renderFailed
            ? 'Inline preview could not load (check internet for viewer script or tap below to open externally).'
            : 'Preparing PDF preview...'}
        </Text>
        {onOpenExternal ? (
          <TouchableOpacity style={styles.fallbackBtn} onPress={onOpenExternal}>
            <Feather name="external-link" size={15} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text style={styles.fallbackBtnText}>Open Externally</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebViewComponent
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html: PDF_VIEWER_HTML, baseUrl: 'https://cdnjs.cloudflare.com/' }}
        style={{ flex: 1, backgroundColor: '#0F172A' }}
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="always"
        allowFileAccess
        cacheEnabled
        cacheMode="LOAD_CACHE_ELSE_NETWORK"
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color="#FFFFFF" />
          </View>
        )}
        onLoadEnd={() => setWebViewReady(true)}
        onMessage={(e) => {
          const msg = e?.nativeEvent?.data;
          if (msg === 'WEBVIEW_READY') {
            setWebViewReady(true);
          } else if (msg === 'PDFJS_MISSING' || msg === 'PDF_ERROR') {
            setRenderFailed(true);
          }
        }}
        onError={() => setRenderFailed(true)}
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
    ...StyleSheet.absoluteFillObject,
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
