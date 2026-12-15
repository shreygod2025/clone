import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Alert,
  RefreshControl,
  Platform,
  StatusBar,
  Linking,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { COLORS } from '../theme/colors';
import { api } from '../services/api';
import PdfViewer, { prewarmPdfAssets } from '../components/PdfViewer';

let FileSystem = null;
let Sharing = null;
let IntentLauncher = null;
if (Platform.OS !== 'web') {
  try {
    FileSystem = require('expo-file-system/legacy');
  } catch {
    FileSystem = null;
  }
  try {
    Sharing = require('expo-sharing');
  } catch {
    Sharing = null;
  }
  if (Platform.OS === 'android') {
    try {
      IntentLauncher = require('expo-intent-launcher');
    } catch {
      IntentLauncher = null;
    }
  }
}

const SCOPES = [
  { id: 'all', label: 'All Files', icon: 'layers' },
  { id: 'my_drive', label: 'My Drive', icon: 'hard-drive' },
  { id: 'shared', label: 'Shared', icon: 'users' },
  { id: 'logs', label: 'Logs', icon: 'clock' },
];

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso).slice(0, 16);
  }
}

function detectPreviewKind(item) {
  if (!item) return 'binary';
  if (item.type === 'link') return 'link';
  const name = (item.name || '').toLowerCase();
  const mime = (item.mime_type || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(name)) return 'image';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.docx')) return 'docx';
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm') || name.endsWith('.csv')) return 'spreadsheet';
  if (item.is_editable_text || mime.startsWith('text/') || /\.(txt|md|json|xml|html|js|py)$/.test(name)) {
    return 'text';
  }
  return 'binary';
}

function getItemIconMeta(item) {
  if (item.is_virtual_hub && item.type === 'folder') {
    return { name: 'folder', color: '#4338CA', bg: '#EEF2FF' };
  }
  if (item.type === 'folder') {
    return { name: 'folder', color: '#D97706', bg: '#FEF3C7' };
  }
  if (item.type === 'link') {
    if (item.is_virtual_hub) {
      return { name: 'external-link', color: '#4338CA', bg: '#EEF2FF' };
    }
    return { name: 'link-2', color: '#2563EB', bg: '#DBEAFE' };
  }
  const kind = detectPreviewKind(item);
  if (kind === 'image') return { name: 'image', color: '#7C3AED', bg: '#F3E8FF' };
  if (kind === 'pdf') return { name: 'file-text', color: '#DC2626', bg: '#FEE2E2' };
  if (kind === 'spreadsheet') return { name: 'grid', color: '#2563EB', bg: '#DBEAFE' };
  if (kind === 'docx') return { name: 'file-text', color: '#0284C7', bg: '#E0F2FE' };
  return { name: 'file-text', color: '#182858', bg: '#EFF6FF' };
}

function FileManagementScreen({ user, onBackToChat }) {
  const insets = useSafeAreaInsets();
  const viewerTopPadding =
    Platform.OS === 'web'
      ? 14
      : Math.max(insets?.top || 0, Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 46) + 8;
  const [scope, setScope] = useState('all'); // 'all' | 'my_drive' | 'shared' | 'logs'
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [r2Configured, setR2Configured] = useState(false);
  const [isAdmin, setIsAdmin] = useState(
    user?.role === 'admin' || user?.role === 'super_admin'
  );
  const [errorMsg, setErrorMsg] = useState('');

  // Logs state
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logActionFilter, setLogActionFilter] = useState('all'); // 'all' | 'read' | 'write'

  // Team users for sharing permissions
  const [teamUsers, setTeamUsers] = useState([]);

  // Create menu + modals
  const [createMenuVisible, setCreateMenuVisible] = useState(false);
  const [newFolderModal, setNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFileModal, setNewFileModal] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [newLinkModal, setNewLinkModal] = useState(false);
  const [newLinkName, setNewLinkName] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newLinkDesc, setNewLinkDesc] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Item action sheet / rename / share
  const [actionItem, setActionItem] = useState(null);
  const [renameModal, setRenameModal] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [shareModal, setShareModal] = useState(false);
  const [sharePermissions, setSharePermissions] = useState([]);
  const [shareSearch, setShareSearch] = useState('');

  // Viewer / Editor Modal
  const previewCacheRef = useRef({});
  const [viewerVisible, setViewerVisible] = useState(false);
  const [activeFile, setActiveFile] = useState(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editName, setEditName] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState(null);
  const [pdfLocalUri, setPdfLocalUri] = useState(null);
  const [pdfDataUrl, setPdfDataUrl] = useState(null);
  const [downloadingExternal, setDownloadingExternal] = useState(false);

  // Silently pre-cache pdf.js assets once when Files tab opens
  useEffect(() => {
    if (Platform.OS !== 'web') {
      prewarmPdfAssets().catch(() => {});
    }
  }, []);
  const [officePreview, setOfficePreview] = useState(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [savingFile, setSavingFile] = useState(false);

  const searchTimerRef = useRef(null);
  const itemsCacheRef = useRef({});
  const logsCacheRef = useRef({});
  const teamUsersFetchedRef = useRef(false);

  const loadItems = useCallback(
    async ({ folderId = currentFolderId, q = searchQuery, activeScope = scope, silent = false, force = false } = {}) => {
      if (activeScope === 'logs') return;
      const trimmedSearch = (q || '').trim();
      const cacheKey = `${activeScope}:${folderId || 'root'}`;

      if (!force && !trimmedSearch && itemsCacheRef.current[cacheKey]) {
        const cached = itemsCacheRef.current[cacheKey];
        setItems(cached.items);
        setBreadcrumbs(cached.breadcrumbs);
        setR2Configured(cached.r2Configured);
        setIsAdmin(cached.isAdmin);
        setErrorMsg('');
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!silent) setLoading(true);
      setErrorMsg('');
      const isHubFolder = Boolean(folderId && String(folderId).startsWith('__hub__'));
      const res = await api.listFileItems({
        parentId: trimmedSearch && !isHubFolder ? null : folderId,
        search: q,
        scope: activeScope,
      });
      if (res.success) {
        const nextItems = res.items || [];
        const nextBreadcrumbs = res.breadcrumbs || [];
        const nextR2 = !!res.r2Configured;
        const nextAdmin = typeof res.isAdmin === 'boolean' ? res.isAdmin : isAdmin;

        setItems(nextItems);
        setBreadcrumbs(nextBreadcrumbs);
        setR2Configured(nextR2);
        setIsAdmin(nextAdmin);

        if (!trimmedSearch) {
          itemsCacheRef.current[cacheKey] = {
            items: nextItems,
            breadcrumbs: nextBreadcrumbs,
            r2Configured: nextR2,
            isAdmin: nextAdmin,
          };
        }
      } else {
        setErrorMsg(res.error || 'Could not load files');
      }
      setLoading(false);
      setRefreshing(false);
    },
    [currentFolderId, searchQuery, scope, isAdmin]
  );

  const loadLogs = useCallback(
    async (actionFilter = logActionFilter, { force = false } = {}) => {
      if (!force && logsCacheRef.current[actionFilter]) {
        setLogs(logsCacheRef.current[actionFilter]);
        setLogsLoading(false);
        setRefreshing(false);
        return;
      }
      setLogsLoading(true);
      const res = await api.listFileLogs({ action: actionFilter, limit: 100 });
      if (res.success) {
        const nextLogs = res.logs || [];
        logsCacheRef.current[actionFilter] = nextLogs;
        setLogs(nextLogs);
      }
      setLogsLoading(false);
      setRefreshing(false);
    },
    [logActionFilter]
  );

  useEffect(() => {
    if (scope === 'logs') {
      loadLogs(logActionFilter);
    } else {
      loadItems({ folderId: currentFolderId, q: searchQuery, activeScope: scope });
    }
  }, [scope, currentFolderId, logActionFilter]);

  useEffect(() => {
    if (teamUsersFetchedRef.current) return;
    teamUsersFetchedRef.current = true;
    api.fetchTeamUsers().then((res) => {
      if (res?.success && Array.isArray(res.users)) {
        setTeamUsers(res.users);
      }
    }).catch(() => {});
  }, []);

  const invalidateAndReload = useCallback(() => {
    itemsCacheRef.current = {};
    logsCacheRef.current = {};
    loadItems({ silent: true, force: true });
  }, [loadItems]);

  const handleSearchChange = useCallback((text) => {
    setSearchQuery(text);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      if (scope !== 'logs') {
        loadItems({ folderId: currentFolderId, q: text, activeScope: scope, silent: true, force: true });
      }
    }, 300);
  }, [scope, currentFolderId, loadItems]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    if (scope === 'logs') {
      loadLogs(logActionFilter, { force: true });
    } else {
      loadItems({ folderId: currentFolderId, q: searchQuery, activeScope: scope, silent: true, force: true });
    }
  }, [scope, logActionFilter, currentFolderId, searchQuery, loadLogs, loadItems]);

  const handleScopeChange = useCallback((nextScope) => {
    setScope(nextScope);
    setCurrentFolderId(null);
    setBreadcrumbs([]);
  }, []);

  const handleNavigateFolder = useCallback((folderId) => {
    setSearchQuery('');
    setCurrentFolderId(folderId || null);
  }, []);

  const handleGoUp = useCallback(() => {
    if (breadcrumbs.length <= 1) {
      setCurrentFolderId(null);
      setBreadcrumbs([]);
    } else {
      const parentCrumb = breadcrumbs[breadcrumbs.length - 2];
      setCurrentFolderId(parentCrumb?.id || null);
    }
  }, [breadcrumbs]);

  // ── Create Handlers ────────────────────────────────────────────────────────
  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) {
      Alert.alert('Required', 'Please enter a folder name.');
      return;
    }
    setSubmitting(true);
    const res = await api.createFileFolder(newFolderName.trim(), currentFolderId);
    setSubmitting(false);
    if (res.success) {
      setNewFolderName('');
      setNewFolderModal(false);
      invalidateAndReload();
    } else {
      Alert.alert('Error', res.error || 'Could not create folder');
    }
  };

  const handleCreateFile = async () => {
    if (!newFileName.trim()) {
      Alert.alert('Required', 'Please enter a file name (e.g., notes.txt).');
      return;
    }
    const finalName = newFileName.trim().includes('.')
      ? newFileName.trim()
      : `${newFileName.trim()}.txt`;
    setSubmitting(true);
    const res = await api.createFileDocument(finalName, newFileContent, currentFolderId);
    setSubmitting(false);
    if (res.success) {
      setNewFileName('');
      setNewFileContent('');
      setNewFileModal(false);
      invalidateAndReload();
    } else {
      Alert.alert('Error', res.error || 'Could not create file');
    }
  };

  const handleCreateLink = async () => {
    if (!newLinkName.trim() || !newLinkUrl.trim()) {
      Alert.alert('Required', 'Please enter both title and URL (starting with http:// or https://).');
      return;
    }
    setSubmitting(true);
    const res = await api.createFileLink(
      newLinkName.trim(),
      newLinkUrl.trim(),
      newLinkDesc.trim(),
      currentFolderId
    );
    setSubmitting(false);
    if (res.success) {
      setNewLinkName('');
      setNewLinkUrl('');
      setNewLinkDesc('');
      setNewLinkModal(false);
      invalidateAndReload();
    } else {
      Alert.alert('Error', res.error || 'Could not save link');
    }
  };

  const handleUploadDocument = async () => {
    setCreateMenuVisible(false);

    // On Native, wait briefly for Modal dismissal animation before launching native picker
    if (Platform.OS !== 'web') {
      await new Promise((r) => setTimeout(r, 250));
    }

    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0];

      setUploading(true);
      const res = await api.uploadFileItem(
        {
          uri: asset.uri,
          name: asset.name || `document_${Date.now()}`,
          mimeType: asset.mimeType,
          file: asset.file,
        },
        currentFolderId
      );
      setUploading(false);
      if (res.success) {
        invalidateAndReload();
      } else {
        Alert.alert('Upload Failed', res.error || 'Could not upload file');
      }
    } catch (err) {
      setUploading(false);
      Alert.alert('Upload Error', err.message || 'Could not pick file');
    }
  };

  const handleUploadFromGallery = async () => {
    setCreateMenuVisible(false);

    if (Platform.OS === 'web') {
      return handleUploadDocument();
    }

    await new Promise((r) => setTimeout(r, 250));

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Required', 'Please allow photo/media access to upload photos or videos.');
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0];
      const fileName =
        asset.fileName ||
        (asset.uri ? asset.uri.split('?')[0].split('/').pop() : '') ||
        `media_${Date.now()}.${asset.type === 'video' ? 'mp4' : 'jpg'}`;
      const mimeType =
        asset.mimeType || (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');

      setUploading(true);
      const res = await api.uploadFileItem(
        { uri: asset.uri, name: fileName, mimeType },
        currentFolderId
      );
      setUploading(false);
      if (res.success) {
        invalidateAndReload();
      } else {
        Alert.alert('Upload Failed', res.error || 'Could not upload media');
      }
    } catch (err) {
      setUploading(false);
      Alert.alert('Upload Error', err.message || 'Could not pick media');
    }
  };

  // ── Open Item (Folder / Link / File Viewer) ────────────────────────────────
  const handleOpenItem = async (item) => {
    if (item.type === 'folder') {
      handleNavigateFolder(item.id);
      return;
    }

    if (item.type === 'link') {
      const openResolvedUrl = (rawUrl) => {
        const resolved = api.resolveHubRedirectUrl(rawUrl);
        if (!resolved) return;
        Linking.openURL(resolved).catch(() =>
          Alert.alert('Cannot Open Link', resolved)
        );
      };
      if (item.is_virtual_hub && item.external_url) {
        openResolvedUrl(item.external_url);
        return;
      }
      // Trigger read log on backend, then open resolved URL
      api.getFileItem(item.id)
        .then((detail) => openResolvedUrl(detail?.item?.external_url || item.external_url))
        .catch(() => openResolvedUrl(item.external_url));
      return;
    }

    const kindGuess = detectPreviewKind(item);
    const cacheKey = `${item.id}:${item.updated_at || item.size_bytes || ''}`;
    const cached = previewCacheRef.current[cacheKey];

    setActiveFile(item);
    setEditName(item.name || '');
    setEditContent('');
    setImageDataUrl(null);
    setPdfLocalUri(null);
    setPdfDataUrl(null);
    setOfficePreview(null);
    setSheetIndex(0);
    setViewerVisible(true);

    if (cached) {
      if (cached.fullItem) {
        setActiveFile(cached.fullItem);
        setEditName(cached.fullItem.name || '');
        setEditContent(cached.fullItem.text_content || '');
      }
      if (cached.imageDataUrl) setImageDataUrl(cached.imageDataUrl);
      if (cached.pdfLocalUri) setPdfLocalUri(cached.pdfLocalUri);
      if (cached.pdfDataUrl) setPdfDataUrl(cached.pdfDataUrl);
      if (cached.officePreview) setOfficePreview(cached.officePreview);
      setViewerLoading(false);
      // Fire read log silently in background
      api.getFileItem(item.id).catch(() => {});
      return;
    }

    setViewerLoading(true);

    // Fetch metadata + file/preview payload concurrently
    const previewOpts = {
      skipBase64OnNative: true,
      nameHint: item.name || '',
      versionTag: item.updated_at || item.size_bytes || '',
    };
    const previewPromise =
      kindGuess === 'image' || kindGuess === 'pdf'
        ? api.fetchFileAsDataUrl(
            item.id,
            item.mime_type || (kindGuess === 'pdf' ? 'application/pdf' : 'image/jpeg'),
            previewOpts
          )
        : kindGuess === 'docx' || kindGuess === 'spreadsheet'
          ? api.previewOfficeFile(item.id)
          : Promise.resolve(null);

    const [detailRes, previewRes] = await Promise.all([
      api.getFileItem(item.id),
      previewPromise,
    ]);

    const fullItem = detailRes?.success ? detailRes.item : item;
    setActiveFile(fullItem);
    setEditName(fullItem.name || '');
    setEditContent(fullItem.text_content || '');

    const kind = detectPreviewKind(fullItem);
    let finalRes = previewRes;
    if (kind !== kindGuess) {
      if (kind === 'image' || kind === 'pdf') {
        finalRes = await api.fetchFileAsDataUrl(fullItem.id, fullItem.mime_type, previewOpts);
      } else if (kind === 'docx' || kind === 'spreadsheet') {
        finalRes = await api.previewOfficeFile(fullItem.id);
      }
    }

    const cacheEntry = { fullItem };
    if (kind === 'image' && finalRes?.success && (finalRes.localUri || finalRes.dataUrl)) {
      const imgUri = finalRes.localUri || finalRes.dataUrl;
      setImageDataUrl(imgUri);
      cacheEntry.imageDataUrl = imgUri;
    } else if (kind === 'pdf') {
      if (finalRes?.success && (finalRes.localUri || finalRes.dataUrl)) {
        if (finalRes.localUri) {
          setPdfLocalUri(finalRes.localUri);
          cacheEntry.pdfLocalUri = finalRes.localUri;
        }
        if (finalRes.dataUrl) {
          setPdfDataUrl(finalRes.dataUrl);
          cacheEntry.pdfDataUrl = finalRes.dataUrl;
        }
      } else {
        Alert.alert('PDF Load Failed', finalRes?.error || 'Could not load PDF file.');
      }
    } else if ((kind === 'docx' || kind === 'spreadsheet') && finalRes?.success && finalRes.preview) {
      setOfficePreview(finalRes.preview);
      cacheEntry.officePreview = finalRes.preview;
    }

    if (kind !== 'text') {
      previewCacheRef.current[cacheKey] = cacheEntry;
    }

    setViewerLoading(false);
  };

  const handleSaveTextFile = async () => {
    if (!activeFile) return;
    setSavingFile(true);
    const res = await api.updateFileItem(activeFile.id, {
      name: editName.trim() || activeFile.name,
      content: editContent,
    });
    setSavingFile(false);
    if (res.success) {
      setActiveFile(res.item);
      Alert.alert('Saved', 'File updated successfully.');
      invalidateAndReload();
    } else {
      Alert.alert('Error', res.error || 'Could not save file');
    }
  };

  const handleOpenExternalDownload = async (item) => {
    if (!item || downloadingExternal) return;

    if (Platform.OS === 'web') {
      setDownloadingExternal(true);
      try {
        const res = await api.fetchFileAsDataUrl(item.id);
        if (res.success && res.dataUrl) {
          const link = document.createElement('a');
          link.href = res.dataUrl;
          link.download = item.name || 'file';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          Alert.alert('Download Failed', res.error || 'Could not download file.');
        }
      } catch (err) {
        Alert.alert('Download Failed', err?.message || 'Unable to download file.');
      } finally {
        setDownloadingExternal(false);
      }
      return;
    }

    // Native (Android / iOS): download with Authorization Bearer header into app cache & open directly
    if (!FileSystem?.downloadAsync) {
      Alert.alert(
        'Rebuild Required',
        'External PDF opening requires the latest APK build with file-system support.'
      );
      return;
    }

    setDownloadingExternal(true);
    try {
      // Reuse the exact cached file downloaded for preview (instant open, zero re-download)
      const dlRes = await api.downloadFileToCache(
        item.id,
        item.name || `file_${item.id}.pdf`,
        item.updated_at || item.size_bytes || ''
      );
      if (!dlRes.success || !dlRes.localUri) {
        throw new Error(dlRes.error || 'Could not download file.');
      }
      const localUri = dlRes.localUri;

      if (Platform.OS === 'android' && FileSystem.getContentUriAsync && IntentLauncher?.startActivityAsync) {
        try {
          const contentUri = await FileSystem.getContentUriAsync(localUri);
          await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
            data: contentUri,
            type: item.mime_type || 'application/pdf',
            // Android Intent.FLAG_GRANT_READ_URI_PERMISSION
            flags: 1,
          });
          return;
        } catch {
          // Fall back to the share sheet if no installed app can view this file.
        }
      }

      if (Sharing?.isAvailableAsync && Sharing?.shareAsync) {
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(localUri, {
            mimeType: item.mime_type || 'application/pdf',
            UTI: 'com.adobe.pdf',
            dialogTitle: item.name || 'Open File',
          });
          return;
        }
      }
      Alert.alert('Downloaded', `Saved to cache: ${localUri}`);
    } catch (err) {
      Alert.alert('Open Failed', err?.message || 'Unable to open this file.');
    } finally {
      setDownloadingExternal(false);
    }
  };

  // ── Rename / Share / Delete ────────────────────────────────────────────────
  const openRenameModal = (item) => {
    setActionItem(item);
    setRenameValue(item.name || '');
    setRenameModal(true);
  };

  const handleConfirmRename = async () => {
    if (!actionItem || !renameValue.trim()) return;
    setSubmitting(true);
    const res = await api.updateFileItem(actionItem.id, { name: renameValue.trim() });
    setSubmitting(false);
    if (res.success) {
      setRenameModal(false);
      setActionItem(null);
      invalidateAndReload();
    } else {
      Alert.alert('Error', res.error || 'Could not rename item');
    }
  };

  const openShareModal = (item) => {
    setActionItem(item);
    setSharePermissions(Array.isArray(item.permissions) ? [...item.permissions] : []);
    setShareSearch('');
    setShareModal(true);
  };

  const toggleUserPermission = (teamUser, accessLevel) => {
    const uid = teamUser.id || teamUser.user_id;
    if (!uid) return;
    setSharePermissions((prev) => {
      const existing = prev.find((p) => p.user_id === uid);
      if (existing && existing.access === accessLevel) {
        return prev.filter((p) => p.user_id !== uid);
      }
      const next = prev.filter((p) => p.user_id !== uid);
      next.push({
        user_id: uid,
        user_name: teamUser.name || teamUser.email || 'User',
        user_email: teamUser.email || '',
        access: accessLevel,
      });
      return next;
    });
  };

  const handleSavePermissions = async () => {
    if (!actionItem) return;
    setSubmitting(true);
    const res = await api.updateFilePermissions(actionItem.id, sharePermissions);
    setSubmitting(false);
    if (res.success) {
      setShareModal(false);
      setActionItem(null);
      invalidateAndReload();
      Alert.alert('Updated', 'Access permissions saved.');
    } else {
      Alert.alert('Error', res.error || 'Could not update permissions');
    }
  };

  const handleDeleteItem = (item) => {
    const confirmMsg =
      item.type === 'folder'
        ? `Delete folder "${item.name}" and everything inside it?`
        : `Delete "${item.name}" permanently?`;

    const performDelete = async () => {
      const res = await api.deleteFileItem(item.id);
      if (res.success) {
        setActionItem(null);
        invalidateAndReload();
      } else {
        Alert.alert('Error', res.error || 'Failed to delete');
      }
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(confirmMsg)) {
        performDelete();
      }
      return;
    }

    Alert.alert('Delete Item', confirmMsg, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: performDelete },
    ]);
  };

  const filteredShareUsers = useMemo(() => {
    return teamUsers.filter((u) => {
      if (actionItem && (u.id === actionItem.owner_id || u.user_id === actionItem.owner_id)) {
        return false;
      }
      if (!shareSearch.trim()) return true;
      const q = shareSearch.toLowerCase();
      return (
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [teamUsers, actionItem, shareSearch]);

  const activeKind = useMemo(() => detectPreviewKind(activeFile), [activeFile]);
  const isInVirtualHub = Boolean(currentFolderId && String(currentFolderId).startsWith('__hub__'));

  return (
    <View style={styles.container}>
      {/* Compact Navy Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.headerIconBadge}>
            <Ionicons name="folder-open" size={16} color="#93C5FD" />
          </View>
          <View>
            <Text style={styles.headerTitle}>File Management</Text>
            <Text style={styles.headerSubtitle}>
              {r2Configured ? 'Cloudflare R2 Drive' : 'Team Drive'} • {isAdmin ? 'Admin Access' : 'Member'}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.headerActionBtn}
            onPress={handleRefresh}
            activeOpacity={0.7}
          >
            <Feather name="refresh-cw" size={14} color="#E2E8F0" />
          </TouchableOpacity>
          {scope !== 'logs' && !isInVirtualHub && (
            <TouchableOpacity
              style={styles.headerAddBtn}
              onPress={() => setCreateMenuVisible(true)}
              activeOpacity={0.8}
            >
              <Feather name="plus" size={15} color={COLORS.brandDark} />
              <Text style={styles.headerAddBtnText}>New</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Scope Tabs */}
      <View style={styles.scopeBar}>
        {SCOPES.map((s) => {
          const active = scope === s.id;
          return (
            <TouchableOpacity
              key={s.id}
              style={[styles.scopeTab, active && styles.scopeTabActive]}
              onPress={() => handleScopeChange(s.id)}
              activeOpacity={0.75}
            >
              <Feather
                name={s.icon}
                size={12}
                color={active ? '#FFFFFF' : '#64748B'}
                style={{ marginRight: 4 }}
              />
              <Text style={[styles.scopeTabText, active && styles.scopeTabTextActive]}>
                {s.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Search Bar & Breadcrumbs (for file scopes) */}
      {scope !== 'logs' ? (
        <View style={styles.toolbar}>
          <View style={styles.searchBox}>
            <Feather name="search" size={14} color="#94A3B8" style={{ marginRight: 6 }} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search files, folders, links..."
              placeholderTextColor="#94A3B8"
              value={searchQuery}
              onChangeText={handleSearchChange}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => handleSearchChange('')}>
                <Feather name="x" size={14} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>

          {(currentFolderId || breadcrumbs.length > 0) && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.breadcrumbBar}
              contentContainerStyle={{ alignItems: 'center' }}
            >
              <TouchableOpacity style={styles.crumbChip} onPress={handleGoUp}>
                <Feather name="arrow-left" size={12} color={COLORS.brandNavy} />
                <Text style={styles.crumbBackText}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.crumbItem}
                onPress={() => handleNavigateFolder(null)}
              >
                <Feather name="home" size={12} color="#64748B" />
              </TouchableOpacity>
              {breadcrumbs.map((b, idx) => (
                <View key={b.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather name="chevron-right" size={12} color="#94A3B8" />
                  <TouchableOpacity
                    style={styles.crumbItem}
                    onPress={() => handleNavigateFolder(b.id)}
                  >
                    <Text
                      style={[
                        styles.crumbText,
                        idx === breadcrumbs.length - 1 && styles.crumbTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {b.name}
                    </Text>
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          )}
          {isInVirtualHub && (
            <View style={styles.hubNoticeBanner}>
              <Feather name="external-link" size={12} color="#4338CA" />
              <Text style={styles.hubNoticeText}>
                Admin Redirect Hub (Cloudinary / EC2 · Not stored in R2)
              </Text>
            </View>
          )}
        </View>
      ) : (
        <View style={styles.logFilterBar}>
          {['all', 'read', 'write'].map((f) => {
            const active = logActionFilter === f;
            return (
              <TouchableOpacity
                key={f}
                style={[styles.logFilterChip, active && styles.logFilterChipActive]}
                onPress={() => setLogActionFilter(f)}
              >
                <Text style={[styles.logFilterText, active && styles.logFilterTextActive]}>
                  {f === 'all' ? 'All Events' : f === 'read' ? 'Reads' : 'Writes'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {uploading && (
        <View style={styles.uploadBanner}>
          <ActivityIndicator size="small" color={COLORS.brandNavy} />
          <Text style={styles.uploadBannerText}>Uploading to Drive...</Text>
        </View>
      )}

      {/* Main Content List */}
      <ScrollView
        style={styles.listArea}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[COLORS.brandNavy]}
          />
        }
      >
        {scope === 'logs' ? (
          logsLoading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={COLORS.brandNavy} />
              <Text style={styles.emptySubText}>Loading audit logs...</Text>
            </View>
          ) : logs.length === 0 ? (
            <View style={styles.centerBox}>
              <Feather name="clock" size={34} color="#CBD5E1" />
              <Text style={styles.emptyTitle}>No Activity Logs</Text>
              <Text style={styles.emptySubText}>Read and write file activity appears here.</Text>
            </View>
          ) : (
            logs.map((log, idx) => {
              const isWrite = log.action === 'write';
              return (
                <View key={log.id || `${log.timestamp}-${idx}`} style={styles.logCard}>
                  <View
                    style={[
                      styles.logBadge,
                      { backgroundColor: isWrite ? '#FEF3C7' : '#DBEAFE' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.logBadgeText,
                        { color: isWrite ? '#B45309' : '#1D4ED8' },
                      ]}
                    >
                      {(log.operation || log.action || 'event').replace(/_/g, ' ')}
                    </Text>
                  </View>
                  <Text style={styles.logItemName} numberOfLines={1}>
                    {log.item_name || 'Item'}
                  </Text>
                  <Text style={styles.logMeta}>
                    {log.user_name || log.user_email || 'User'} • {formatDateTime(log.timestamp)}
                  </Text>
                </View>
              );
            })
          )
        ) : loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={COLORS.brandNavy} />
            <Text style={styles.emptySubText}>Loading Drive items...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.centerBox}>
            <Feather name="alert-circle" size={32} color="#DC2626" />
            <Text style={styles.emptyTitle}>Unable to load files</Text>
            <Text style={styles.emptySubText}>{errorMsg}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={handleRefresh}>
              <Text style={styles.retryBtnText}>Try Again</Text>
            </TouchableOpacity>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.centerBox}>
            <Ionicons name="folder-open-outline" size={40} color="#CBD5E1" />
            <Text style={styles.emptyTitle}>
              {searchQuery ? 'No matching files' : 'This folder is empty'}
            </Text>
            <Text style={styles.emptySubText}>
              {isInVirtualHub
                ? 'No redirected documents found in this Central Hub section.'
                : 'Tap "+ New" to create a folder, document, link, or upload a file.'}
            </Text>
          </View>
        ) : (
          items.map((item) => {
            const iconMeta = getItemIconMeta(item);
            return (
              <TouchableOpacity
                key={item.id}
                style={styles.itemCard}
                activeOpacity={0.75}
                onPress={() => handleOpenItem(item)}
              >
                <View style={[styles.itemIconBox, { backgroundColor: iconMeta.bg }]}>
                  <Feather name={iconMeta.name} size={18} color={iconMeta.color} />
                </View>

                <View style={styles.itemBody}>
                  <Text style={styles.itemName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <View style={styles.itemMetaRow}>
                    <Text style={styles.itemMetaText} numberOfLines={1}>
                      {item.type === 'folder'
                        ? 'Folder'
                        : item.type === 'link'
                        ? (item.is_virtual_hub ? 'Redirect' : 'External Link')
                        : formatBytes(item.size_bytes)}
                      {' • '}
                      {item.owner_name || 'Team'}
                      {' • '}
                      {formatDateTime(item.updated_at)}
                    </Text>
                  </View>
                  <View style={styles.itemBadgeRow}>
                    {item.is_virtual_hub ? (
                      <View style={styles.hubPill}>
                        <Feather name="external-link" size={9} color="#4338CA" />
                        <Text style={styles.hubPillText}>
                          {item.source_label || 'Admin Hub Redirect'}
                        </Text>
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.accessPill,
                          item.can_edit ? styles.accessPillWrite : styles.accessPillRead,
                        ]}
                      >
                        <Text
                          style={[
                            styles.accessPillText,
                            { color: item.can_edit ? '#1E40AF' : '#475569' },
                          ]}
                        >
                          {item.can_edit ? 'Read & Write' : 'Read Only'}
                        </Text>
                      </View>
                    )}
                    {Array.isArray(item.permissions) && item.permissions.length > 0 && (
                      <View style={styles.sharedPill}>
                        <Feather name="users" size={9} color="#2563EB" />
                        <Text style={styles.sharedPillText}>{item.permissions.length}</Text>
                      </View>
                    )}
                  </View>
                </View>

                {(item.can_edit || item.can_manage_access) && (
                  <TouchableOpacity
                    style={styles.moreBtn}
                    onPress={() => setActionItem(item)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Feather name="more-vertical" size={16} color="#64748B" />
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* ── MODAL: Create Menu ────────────────────────────────────────────── */}
      <Modal
        visible={createMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateMenuVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setCreateMenuVisible(false)}
        >
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle}>Add to Drive</Text>
            <TouchableOpacity
              style={styles.sheetOption}
              onPress={() => {
                setCreateMenuVisible(false);
                setNewFolderModal(true);
              }}
            >
              <View style={[styles.sheetIcon, { backgroundColor: '#FEF3C7' }]}>
                <Feather name="folder-plus" size={18} color="#D97706" />
              </View>
              <View>
                <Text style={styles.sheetOptTitle}>New Folder</Text>
                <Text style={styles.sheetOptSub}>Organize team files in folders</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={styles.sheetOption} onPress={handleUploadDocument}>
              <View style={[styles.sheetIcon, { backgroundColor: '#EFF6FF' }]}>
                <Feather name="upload" size={18} color="#2563EB" />
              </View>
              <View>
                <Text style={styles.sheetOptTitle}>Upload Document / Any File</Text>
                <Text style={styles.sheetOptSub}>PDF, Word, Excel, CSV, Images & more</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={styles.sheetOption} onPress={handleUploadFromGallery}>
              <View style={[styles.sheetIcon, { backgroundColor: '#F3E8FF' }]}>
                <Feather name="image" size={18} color="#7C3AED" />
              </View>
              <View>
                <Text style={styles.sheetOptTitle}>Upload Photo / Video</Text>
                <Text style={styles.sheetOptSub}>Pick from phone photo & video library</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sheetOption}
              onPress={() => {
                setCreateMenuVisible(false);
                setNewFileModal(true);
              }}
            >
              <View style={[styles.sheetIcon, { backgroundColor: '#E0F2FE' }]}>
                <Feather name="file-plus" size={18} color="#0284C7" />
              </View>
              <View>
                <Text style={styles.sheetOptTitle}>New Text Document</Text>
                <Text style={styles.sheetOptSub}>Create editable notes or docs</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sheetOption}
              onPress={() => {
                setCreateMenuVisible(false);
                setNewLinkModal(true);
              }}
            >
              <View style={[styles.sheetIcon, { backgroundColor: '#DBEAFE' }]}>
                <Feather name="link-2" size={18} color="#2563EB" />
              </View>
              <View>
                <Text style={styles.sheetOptTitle}>Add External / Drive Link</Text>
                <Text style={styles.sheetOptSub}>Save Google Drive, Docs, or Sheet URL</Text>
              </View>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── MODAL: Item Quick Actions (Rename / Share / Delete) ───────────── */}
      <Modal
        visible={!!actionItem && !renameModal && !shareModal}
        transparent
        animationType="fade"
        onRequestClose={() => setActionItem(null)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setActionItem(null)}
        >
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {actionItem?.name}
            </Text>
            {actionItem?.can_edit && (
              <TouchableOpacity
                style={styles.sheetOption}
                onPress={() => openRenameModal(actionItem)}
              >
                <View style={[styles.sheetIcon, { backgroundColor: '#E0F2FE' }]}>
                  <Feather name="edit-2" size={16} color="#0284C7" />
                </View>
                <Text style={styles.sheetOptTitle}>Rename</Text>
              </TouchableOpacity>
            )}
            {actionItem?.can_manage_access && (
              <TouchableOpacity
                style={styles.sheetOption}
                onPress={() => openShareModal(actionItem)}
              >
                <View style={[styles.sheetIcon, { backgroundColor: '#EEF2FF' }]}>
                  <Feather name="share-2" size={16} color="#4F46E5" />
                </View>
                <Text style={styles.sheetOptTitle}>Manage Access & Sharing</Text>
              </TouchableOpacity>
            )}
            {actionItem?.type === 'file' && (
              <TouchableOpacity
                style={styles.sheetOption}
                onPress={() => {
                  const target = actionItem;
                  setActionItem(null);
                  handleOpenExternalDownload(target);
                }}
              >
                <View style={[styles.sheetIcon, { backgroundColor: '#EFF6FF' }]}>
                  <Feather name="download" size={16} color="#2563EB" />
                </View>
                <Text style={styles.sheetOptTitle}>Open / Download</Text>
              </TouchableOpacity>
            )}
            {actionItem?.can_manage_access && (
              <TouchableOpacity
                style={styles.sheetOption}
                onPress={() => handleDeleteItem(actionItem)}
              >
                <View style={[styles.sheetIcon, { backgroundColor: '#FEE2E2' }]}>
                  <Feather name="trash-2" size={16} color="#DC2626" />
                </View>
                <Text style={[styles.sheetOptTitle, { color: '#DC2626' }]}>Delete</Text>
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── MODAL: New Folder ─────────────────────────────────────────────── */}
      <Modal
        visible={newFolderModal}
        transparent
        animationType="slide"
        onRequestClose={() => setNewFolderModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Create New Folder</Text>
            <TextInput
              style={styles.input}
              placeholder="Folder name (e.g. School Proposals)"
              placeholderTextColor="#94A3B8"
              value={newFolderName}
              onChangeText={setNewFolderName}
              autoFocus
            />
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setNewFolderModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleCreateFolder}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Create</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: New Text File ──────────────────────────────────────────── */}
      <Modal
        visible={newFileModal}
        transparent
        animationType="slide"
        onRequestClose={() => setNewFileModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>New Text Document</Text>
            <TextInput
              style={styles.input}
              placeholder="File name (e.g. meeting-notes.txt)"
              placeholderTextColor="#94A3B8"
              value={newFileName}
              onChangeText={setNewFileName}
            />
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Document content..."
              placeholderTextColor="#94A3B8"
              value={newFileContent}
              onChangeText={setNewFileContent}
              multiline
              textAlignVertical="top"
            />
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setNewFileModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleCreateFile}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Create File</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Add External Link ──────────────────────────────────────── */}
      <Modal
        visible={newLinkModal}
        transparent
        animationType="slide"
        onRequestClose={() => setNewLinkModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Add External / Drive Link</Text>
            <TextInput
              style={styles.input}
              placeholder="Title (e.g. Q3 Brochure)"
              placeholderTextColor="#94A3B8"
              value={newLinkName}
              onChangeText={setNewLinkName}
            />
            <TextInput
              style={styles.input}
              placeholder="https://drive.google.com/..."
              placeholderTextColor="#94A3B8"
              value={newLinkUrl}
              onChangeText={setNewLinkUrl}
              autoCapitalize="none"
              keyboardType="url"
            />
            <TextInput
              style={styles.input}
              placeholder="Short description (optional)"
              placeholderTextColor="#94A3B8"
              value={newLinkDesc}
              onChangeText={setNewLinkDesc}
            />
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setNewLinkModal(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleCreateLink}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Add Link</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Rename ─────────────────────────────────────────────────── */}
      <Modal
        visible={renameModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setRenameModal(false);
          setActionItem(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Rename Item</Text>
            <TextInput
              style={styles.input}
              value={renameValue}
              onChangeText={setRenameValue}
              autoFocus
            />
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => {
                  setRenameModal(false);
                  setActionItem(null);
                }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleConfirmRename}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Manage Access / Share ──────────────────────────────────── */}
      <Modal
        visible={shareModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setShareModal(false);
          setActionItem(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.formCard, { maxHeight: '80%' }]}>
            <Text style={styles.formTitle} numberOfLines={1}>
              Share "{actionItem?.name}"
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Search team members..."
              placeholderTextColor="#94A3B8"
              value={shareSearch}
              onChangeText={setShareSearch}
            />
            <ScrollView style={{ maxHeight: 280 }}>
              {filteredShareUsers.map((u) => {
                const uid = u.id || u.user_id;
                const current = sharePermissions.find((p) => p.user_id === uid);
                return (
                  <View key={uid} style={styles.shareUserRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.shareUserName} numberOfLines={1}>
                        {u.name || u.email}
                      </Text>
                      <Text style={styles.shareUserEmail} numberOfLines={1}>
                        {u.email}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[
                          styles.permChip,
                          current?.access === 'read' && styles.permChipReadActive,
                        ]}
                        onPress={() => toggleUserPermission(u, 'read')}
                      >
                        <Text
                          style={[
                            styles.permChipText,
                            current?.access === 'read' && { color: '#1D4ED8' },
                          ]}
                        >
                          Read
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.permChip,
                          current?.access === 'write' && styles.permChipWriteActive,
                        ]}
                        onPress={() => toggleUserPermission(u, 'write')}
                      >
                        <Text
                          style={[
                            styles.permChipText,
                            current?.access === 'write' && { color: '#1E40AF' },
                          ]}
                        >
                          Write
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
            <View style={styles.formActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => {
                  setShareModal(false);
                  setActionItem(null);
                }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleSavePermissions}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Save Access</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: File Viewer / Text Editor ──────────────────────────────── */}
      <Modal
        visible={viewerVisible}
        animationType="slide"
        statusBarTranslucent={true}
        onRequestClose={() => setViewerVisible(false)}
      >
        <View style={styles.viewerContainer}>
          <View style={[styles.viewerHeader, { paddingTop: viewerTopPadding }]}>
            <TouchableOpacity
              onPress={() => setViewerVisible(false)}
              style={styles.viewerBackBtn}
            >
              <Feather name="x" size={20} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={styles.viewerTitle} numberOfLines={1}>
                {activeFile?.name || 'File'}
              </Text>
              <Text style={styles.viewerSub}>
                {formatBytes(activeFile?.size_bytes)} • {activeFile?.can_edit ? 'Editable' : 'Read Only'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.viewerDlBtn}
              onPress={() => handleOpenExternalDownload(activeFile)}
              disabled={downloadingExternal}
            >
              {downloadingExternal ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Feather name="external-link" size={16} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>

          {viewerLoading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={COLORS.brandNavy} />
              <Text style={styles.emptySubText}>Loading preview...</Text>
            </View>
          ) : activeKind === 'text' ? (
            <View style={styles.editorWrap}>
              <TextInput
                style={styles.editorNameInput}
                value={editName}
                onChangeText={setEditName}
                editable={!!activeFile?.can_edit}
                placeholder="File name"
              />
              <TextInput
                style={styles.editorContentInput}
                value={editContent}
                onChangeText={setEditContent}
                editable={!!activeFile?.can_edit}
                multiline
                textAlignVertical="top"
                placeholder="Empty document"
              />
              {activeFile?.can_edit && (
                <TouchableOpacity
                  style={styles.saveDocBtn}
                  onPress={handleSaveTextFile}
                  disabled={savingFile}
                >
                  {savingFile ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <>
                      <Feather name="save" size={15} color="#FFF" style={{ marginRight: 6 }} />
                      <Text style={styles.primaryBtnText}>Save Changes</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
            </View>
          ) : activeKind === 'image' && imageDataUrl ? (
            <View style={styles.imagePreviewWrap}>
              <Image
                source={{ uri: imageDataUrl }}
                style={styles.imagePreview}
                resizeMode="contain"
              />
            </View>
          ) : activeKind === 'pdf' ? (
            <PdfViewer
              pdfLocalUri={pdfLocalUri}
              pdfDataUrl={pdfDataUrl}
              fileName={activeFile?.name}
              onOpenExternal={() => handleOpenExternalDownload(activeFile)}
            />
          ) : activeKind === 'docx' && officePreview ? (
            <ScrollView style={styles.docPreviewScroll} contentContainerStyle={{ padding: 16 }}>
              {(officePreview.paragraphs || []).map((p, idx) => (
                <Text key={idx} style={styles.docPara}>
                  {p}
                </Text>
              ))}
            </ScrollView>
          ) : activeKind === 'spreadsheet' && officePreview?.sheets?.length ? (
            <View style={{ flex: 1 }}>
              {officePreview.sheets.length > 1 && (
                <ScrollView
                  horizontal
                  style={styles.sheetTabs}
                  showsHorizontalScrollIndicator={false}
                >
                  {officePreview.sheets.map((s, idx) => (
                    <TouchableOpacity
                      key={s.name}
                      style={[styles.sheetTabBtn, idx === sheetIndex && styles.sheetTabBtnActive]}
                      onPress={() => setSheetIndex(idx)}
                    >
                      <Text
                        style={[
                          styles.sheetTabText,
                          idx === sheetIndex && { color: '#FFF' },
                        ]}
                      >
                        {s.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
              <ScrollView horizontal style={{ flex: 1 }}>
                <ScrollView contentContainerStyle={{ padding: 12 }}>
                  {(officePreview.sheets[sheetIndex]?.rows || []).slice(0, 100).map((row, rIdx) => (
                    <View
                      key={rIdx}
                      style={[styles.tableRow, rIdx === 0 && styles.tableHeaderRow]}
                    >
                      {row.map((cell, cIdx) => (
                        <Text
                          key={cIdx}
                          style={[styles.tableCell, rIdx === 0 && styles.tableHeaderCell]}
                          numberOfLines={2}
                        >
                          {cell}
                        </Text>
                      ))}
                    </View>
                  ))}
                </ScrollView>
              </ScrollView>
            </View>
          ) : (
            <View style={styles.centerBox}>
              <Feather name="file" size={44} color="#94A3B8" />
              <Text style={styles.emptyTitle}>{activeFile?.name}</Text>
              <Text style={styles.emptySubText}>
                {activeFile?.mime_type || 'Binary file'} • {formatBytes(activeFile?.size_bytes)}
              </Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { marginTop: 16, paddingHorizontal: 20 }]}
                onPress={() => handleOpenExternalDownload(activeFile)}
              >
                <Text style={styles.primaryBtnText}>Open / Download File</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgMain,
  },
  header: {
    backgroundColor: COLORS.headerBg,
    paddingTop: Platform.OS === 'ios' ? 12 : 8,
    paddingBottom: 9,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.headerBorder,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  headerIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: COLORS.headerSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  headerSubtitle: {
    color: COLORS.liveBlue,
    fontSize: 10.5,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: COLORS.headerSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.brandRed,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    gap: 4,
  },
  headerAddBtnText: {
    color: COLORS.brandDark,
    fontSize: 12,
    fontWeight: '700',
  },
  scopeBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  scopeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  scopeTabActive: {
    backgroundColor: COLORS.brandNavy,
  },
  scopeTabText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  scopeTabTextActive: {
    color: '#FFFFFF',
  },
  toolbar: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: COLORS.textPrimary,
    paddingVertical: 0,
  },
  breadcrumbBar: {
    marginTop: 8,
    maxHeight: 32,
  },
  crumbChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    marginRight: 6,
    gap: 4,
  },
  crumbBackText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.brandNavy,
  },
  crumbItem: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  crumbText: {
    fontSize: 12,
    color: '#64748B',
    maxWidth: 120,
  },
  crumbTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  logFilterBar: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  logFilterChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  logFilterChipActive: {
    backgroundColor: COLORS.brandNavy,
    borderColor: COLORS.brandNavy,
  },
  logFilterText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  logFilterTextActive: {
    color: '#FFFFFF',
  },
  uploadBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    paddingVertical: 8,
    gap: 8,
  },
  uploadBannerText: {
    color: COLORS.brandNavy,
    fontSize: 12.5,
    fontWeight: '600',
  },
  listArea: {
    flex: 1,
  },
  listContent: {
    padding: 12,
    paddingBottom: 28,
    gap: 9,
  },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    marginTop: 10,
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  emptySubText: {
    marginTop: 4,
    fontSize: 12.5,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 12,
    backgroundColor: COLORS.brandNavy,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  itemIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: {
    flex: 1,
  },
  itemName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  itemMetaRow: {
    marginTop: 2,
  },
  itemMetaText: {
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  itemBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 5,
  },
  accessPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  accessPillWrite: {
    backgroundColor: '#DBEAFE',
  },
  accessPillRead: {
    backgroundColor: '#F1F5F9',
  },
  accessPillText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  sharedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    gap: 3,
  },
  sharedPillText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#2563EB',
  },
  hubNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 8,
    gap: 6,
  },
  hubNoticeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#3730A3',
    flex: 1,
  },
  hubPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    gap: 4,
  },
  hubPillText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#4338CA',
  },
  moreBtn: {
    padding: 6,
  },
  logCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  logBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    marginBottom: 4,
  },
  logBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  logItemName: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  logMeta: {
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 18,
  },
  sheetCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    gap: 6,
  },
  sheetTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
    marginBottom: 8,
  },
  sheetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  sheetIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetOptTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  sheetOptSub: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
  },
  formTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
    marginBottom: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: COLORS.textPrimary,
    marginBottom: 10,
    backgroundColor: '#F8FAFC',
  },
  textArea: {
    height: 130,
  },
  formActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: '#F1F5F9',
  },
  cancelBtnText: {
    color: '#475569',
    fontWeight: '600',
    fontSize: 13,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: COLORS.brandNavy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  shareUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 8,
  },
  shareUserName: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  shareUserEmail: {
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  permChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  permChipReadActive: {
    backgroundColor: '#DBEAFE',
    borderColor: '#3B82F6',
  },
  permChipWriteActive: {
    backgroundColor: '#DBEAFE',
    borderColor: '#2563EB',
  },
  permChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  viewerContainer: {
    flex: 1,
    backgroundColor: COLORS.bgMain,
  },
  viewerHeader: {
    backgroundColor: COLORS.headerBg,
    paddingTop: 14,
    paddingBottom: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  viewerBackBtn: {
    padding: 6,
  },
  viewerTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  viewerSub: {
    color: COLORS.liveBlue,
    fontSize: 11,
  },
  viewerDlBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: COLORS.headerSubtle,
  },
  editorWrap: {
    flex: 1,
    padding: 14,
  },
  editorNameInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textPrimary,
    marginBottom: 10,
  },
  editorContentInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    fontSize: 13.5,
    color: COLORS.textPrimary,
  },
  saveDocBtn: {
    marginTop: 12,
    backgroundColor: COLORS.brandNavy,
    paddingVertical: 12,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imagePreviewWrap: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
  },
  imagePreview: {
    width: '100%',
    height: '100%',
  },
  docPreviewScroll: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  docPara: {
    fontSize: 13.5,
    lineHeight: 20,
    color: COLORS.textPrimary,
    marginBottom: 10,
  },
  sheetTabs: {
    maxHeight: 44,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sheetTabBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    marginRight: 8,
  },
  sheetTabBtnActive: {
    backgroundColor: COLORS.brandNavy,
  },
  sheetTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  tableHeaderRow: {
    backgroundColor: '#EFF6FF',
  },
  tableCell: {
    width: 130,
    padding: 8,
    fontSize: 12,
    color: COLORS.textPrimary,
    borderRightWidth: 1,
    borderRightColor: '#F1F5F9',
  },
  tableHeaderCell: {
    fontWeight: '700',
    color: COLORS.brandNavy,
  },
});

export default React.memo(FileManagementScreen);
