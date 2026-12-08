import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';

let WebViewComponent = null;
try {
  WebViewComponent = require('react-native-webview').WebView;
} catch {
  WebViewComponent = null;
}

function buildPdfHtml(base64Payload) {
  const safeBase64 = JSON.stringify(base64Payload || '');
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0f172a; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 8px 6px 64px; }
    #status { color: #cbd5e1; font-size: 12px; text-align: center; padding: 8px 10px 10px; }
    #pages { display: flex; flex-direction: column; align-items: center; gap: 10px; }
    canvas { width: 100%; max-width: 900px; height: auto; background: #ffffff; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.35); }
  </style>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
</head>
<body>
  <div id="status">Loading PDF...</div>
  <div id="pages"></div>
  <script>
    (function () {
      try {
        var b64 = ${safeBase64};
        if (!b64) {
          document.getElementById('status').innerText = 'Empty PDF data.';
          return;
        }
        var raw = atob(b64);
        var bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) {
          bytes[i] = raw.charCodeAt(i);
        }
        if (!window.pdfjsLib) {
          document.getElementById('status').innerText = 'PDF renderer unavailable offline. Tap Open / Share PDF below.';
          if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDFJS_MISSING');
          return;
        }
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        pdfjsLib.getDocument({ data: bytes, disableAutoFetch: true, disableStream: true }).promise.then(function (pdf) {
          var total = pdf.numPages;
          var container = document.getElementById('pages');
          var statusEl = document.getElementById('status');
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
            });
          };
          renderPage(1);
        }).catch(function (err) {
          document.getElementById('status').innerText = 'Could not render PDF inline: ' + (err && err.message ? err.message : 'Error');
          if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDF_ERROR');
        });
      } catch (e) {
        document.getElementById('status').innerText = 'Error reading PDF.';
        if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('PDF_ERROR');
      }
    })();
  </script>
</body>
</html>`;
}

export default function PdfViewer({ pdfDataUrl, fileName, onOpenExternal }) {
  const [renderFailed, setRenderFailed] = useState(false);

  const base64Data = useMemo(() => {
    if (!pdfDataUrl) return '';
    const idx = pdfDataUrl.indexOf(',');
    return idx >= 0 ? pdfDataUrl.slice(idx + 1) : pdfDataUrl;
  }, [pdfDataUrl]);

  const htmlSource = useMemo(() => buildPdfHtml(base64Data), [base64Data]);

  if (!WebViewComponent || !base64Data || renderFailed) {
    return (
      <View style={styles.fallbackBox}>
        <Feather name="file-text" size={44} color="#DC2626" />
        <Text style={styles.fallbackTitle}>{fileName || 'PDF Document'}</Text>
        <Text style={styles.fallbackSub}>
          Tap below to open this PDF using your device's PDF reader.
        </Text>
        <TouchableOpacity style={styles.fallbackBtn} onPress={onOpenExternal}>
          <Feather name="external-link" size={15} color="#FFFFFF" style={{ marginRight: 6 }} />
          <Text style={styles.fallbackBtnText}>Open in PDF App</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebViewComponent
        originWhitelist={['*']}
        source={{ html: htmlSource }}
        style={{ flex: 1, backgroundColor: '#0F172A' }}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        cacheMode="LOAD_CACHE_ELSE_NETWORK"
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loadingOverlay}>
            <ActivityIndicator size="large" color="#FFFFFF" />
          </View>
        )}
        onMessage={(e) => {
          const msg = e?.nativeEvent?.data;
          if (msg === 'PDFJS_MISSING' || msg === 'PDF_ERROR') {
            setRenderFailed(true);
          }
        }}
        onError={() => setRenderFailed(true)}
      />
      <TouchableOpacity style={styles.floatingOpenBtn} onPress={onOpenExternal} activeOpacity={0.85}>
        <Feather name="share" size={14} color="#FFFFFF" style={{ marginRight: 6 }} />
        <Text style={styles.floatingOpenText}>Open / Share PDF</Text>
      </TouchableOpacity>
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
    maxWidth: 280,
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
  floatingOpenBtn: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#182858',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    elevation: 4,
  },
  floatingOpenText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
