import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';

export function prewarmPdfAssets() {
  return Promise.resolve();
}

export default function PdfViewer({ pdfDataUrl, fileName, onOpenExternal }) {
  const [blobUrl, setBlobUrl] = useState(null);

  useEffect(() => {
    if (!pdfDataUrl) {
      setBlobUrl(null);
      return undefined;
    }

    let createdUrl = null;
    try {
      if (pdfDataUrl.startsWith('data:')) {
        const parts = pdfDataUrl.split(',');
        const b64 = parts[1] || '';
        const binStr = atob(b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) {
          bytes[i] = binStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/pdf' });
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      } else {
        setBlobUrl(pdfDataUrl);
      }
    } catch {
      setBlobUrl(pdfDataUrl);
    }

    return () => {
      if (createdUrl) {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {}
      }
    };
  }, [pdfDataUrl]);

  if (!blobUrl) {
    return (
      <View style={styles.fallbackBox}>
        <Feather name="file-text" size={40} color="#94A3B8" />
        <Text style={styles.fallbackTitle}>{fileName || 'PDF Document'}</Text>
        <TouchableOpacity style={styles.fallbackBtn} onPress={onOpenExternal}>
          <Text style={styles.fallbackBtnText}>Open / Download PDF</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {React.createElement('iframe', {
        title: fileName || 'PDF Preview',
        src: blobUrl,
        style: { width: '100%', height: '100%', border: 'none' },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1E293B',
  },
  fallbackBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  fallbackTitle: {
    marginTop: 10,
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  fallbackBtn: {
    marginTop: 14,
    backgroundColor: '#182858',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 9,
  },
  fallbackBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
});
