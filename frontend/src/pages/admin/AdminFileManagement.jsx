import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AdminLayout } from './AdminDashboard';
import { useAuth } from '../../context/AuthContext';
import fetchClient from '@/utils/fetchClient';
import { getCachedData } from '../../utils/apiCache';
import { toast } from 'sonner';
import UserPicker from '../../components/UserPicker';
import {
  Folder, FileText, Upload, FolderPlus, FilePlus, Search,
  Download, Share2, Trash2, Edit3, Eye, ChevronRight, Home,
  RefreshCw, LayoutGrid, List, Shield, Users, Clock,
  HardDrive, Lock, Check, X, History, Save, Link2, ExternalLink,
  FolderUp, ZoomIn, ZoomOut
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const BACKEND_ORIGIN = (process.env.REACT_APP_BACKEND_URL || '').replace(/\/+$/, '');

const normalizeVendorUrl = (url) => {
  if (!url) return url;
  const OLD = /https?:\/\/(?:[^/]*\.(?:stage-)?preview\.emergentagent\.com|vendorplus-4\.emergent\.host)/g;
  return String(url)
    .replace(new RegExp(`${OLD.source}(?=/api/)`, 'g'), 'https://vendor-panel-6kjc.onrender.com')
    .replace(OLD, 'https://vendorplus.oll.co');
};

const PROXY_URL_RE = /res\.cloudinary\.com|[^.]+\.emergent\.host|vendor-panel-6kjc\.onrender\.com/i;
const HUB_BLOB_PATH_RE = /^\/api\/file-management\/hub\/(?:custom-invoice|brochure)\//;

const isHubBlobHandled = (url) => {
  const s = String(url || '').trim();
  return HUB_BLOB_PATH_RE.test(s) || PROXY_URL_RE.test(s);
};

const detectBlobMime = async (blobData, headerContentType, urlHint = '') => {
  const rawCt = String(headerContentType || '').split(';')[0].trim().toLowerCase();
  if (rawCt && !['application/octet-stream', 'binary/octet-stream', 'application/x-download'].includes(rawCt)) {
    return rawCt;
  }
  try {
    const slice = blobData instanceof Blob ? blobData.slice(0, 16) : new Blob([blobData]).slice(0, 16);
    const bytes = new Uint8Array(await slice.arrayBuffer());
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'application/pdf';
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  } catch {
    // ignore header sniff error
  }
  const cleanPath = String(urlHint || '').split('?')[0].toLowerCase();
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (cleanPath.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'application/pdf';
};

const extractBlobError = async (err) => {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.detail) return parsed.detail;
    } catch {
      // ignore non-json blob
    }
  } else if (data?.detail) {
    return data.detail;
  }
  return err?.message || 'Could not open document';
};

const resolveHubRedirectUrl = (rawUrl) => {
  if (!rawUrl) return '';
  const url = String(rawUrl).trim();
  const jwt = (typeof localStorage !== 'undefined' && localStorage.getItem('oll_token')) || '';
  if (PROXY_URL_RE.test(url)) {
    const normalized = normalizeVendorUrl(url);
    return `${API}/proxy/file?url=${encodeURIComponent(normalized)}${jwt ? `&token=${encodeURIComponent(jwt)}` : ''}`;
  }
  if (url.startsWith('/api/')) {
    const full = `${BACKEND_ORIGIN}${url}`;
    if (url.startsWith('/api/file-management/hub/') && jwt) {
      const sep = full.includes('?') ? '&' : '?';
      return `${full}${sep}token=${encodeURIComponent(jwt)}`;
    }
    return full;
  }
  return url;
};

const formatBytes = (bytes) => {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDateTime = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

const detectPreviewKind = (file) => {
  if (!file) return 'binary';
  const name = (file.name || '').toLowerCase();
  const mime = (file.mime_type || '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|ogg|m4v)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(name)) return 'audio';
  if (name.endsWith('.docx')) return 'docx';
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return 'spreadsheet';
  if (file.is_editable_text) return 'text';
  return 'binary';
};

const guessMimeFromName = (name, fallback = 'application/octet-stream') => {
  const lower = (name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return fallback;
};

const formatSharedSummary = (permissions = []) => {
  const perms = Array.isArray(permissions) ? permissions : [];
  const hasAllRoles = perms.some((p) => (p.target_type === 'role' || p.role_id) && p.role_id === '*');
  const roleCount = perms.filter((p) => p.target_type === 'role' || (p.role_id && !p.user_id)).length;
  const userCount = perms.length - roleCount;
  const parts = [];
  if (hasAllRoles) {
    parts.push('All Roles');
  } else if (roleCount > 0) {
    parts.push(`${roleCount} role${roleCount === 1 ? '' : 's'}`);
  }
  if (userCount > 0) parts.push(`${userCount} user${userCount === 1 ? '' : 's'}`);
  return parts.join(', ');
};

export default function AdminFileManagement() {
  const { user, getAuthHeaders } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';

  // Navigation & view state
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'my_drive' | 'shared' | 'logs'
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [folderCanEditMap, setFolderCanEditMap] = useState({});
  const currentFolderCanEdit = !currentFolderId || (!currentFolderId.startsWith('__hub__') && folderCanEditMap[currentFolderId] !== false);
  const initialFilesCache = getCachedData('/file-management/items', { scope: 'all' });
  const [breadcrumbs, setBreadcrumbs] = useState(() => initialFilesCache?.breadcrumbs || []);
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [search, setSearch] = useState('');
  const [userFilter, setUserFilter] = useState('');

  // Data state (hydrated immediately from cache when returning from another tab)
  const [items, setItems] = useState(() => initialFilesCache?.items || []);
  const [loading, setLoading] = useState(!initialFilesCache);
  const [allUsers, setAllUsers] = useState(() => {
    const cached = getCachedData('/users', { active_only: true });
    return Array.isArray(cached) ? cached : [];
  });
  const [allRoles, setAllRoles] = useState(() => {
    const cached = getCachedData('/roles');
    return Array.isArray(cached) ? cached.filter((r) => r.is_active !== false) : [];
  });

  // Logs state
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logActionFilter, setLogActionFilter] = useState('all'); // 'all' | 'read' | 'write'

  // Modals state
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [showNewFileModal, setShowNewFileModal] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [creatingFile, setCreatingFile] = useState(false);

  const [showAddLinkModal, setShowAddLinkModal] = useState(false);
  const [newLinkName, setNewLinkName] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newLinkDesc, setNewLinkDesc] = useState('');
  const [creatingLink, setCreatingLink] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  // Viewer / Editor Modal
  const [activeFile, setActiveFile] = useState(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [editFileName, setEditFileName] = useState('');
  const [editFileContent, setEditFileContent] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewKind, setPreviewKind] = useState('binary');
  const [previewDocData, setPreviewDocData] = useState(null);
  const [previewSheetIndex, setPreviewSheetIndex] = useState(0);
  const [previewError, setPreviewError] = useState('');
  const [imageZoom, setImageZoom] = useState(100);
  const previewUrlRef = useRef(null);
  const brochureSchoolIdRef = useRef('');

  const clearPreviewState = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setPreviewDocData(null);
    setPreviewSheetIndex(0);
    setPreviewError('');
    setImageZoom(100);
  }, []);

  useEffect(() => () => clearPreviewState(), [clearPreviewState]);

  // Rename Modal
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  // Share / Permissions Modal
  const [shareTarget, setShareTarget] = useState(null);
  const [sharePermissions, setSharePermissions] = useState([]);
  const [shareTargetType, setShareTargetType] = useState('user'); // 'user' | 'role'
  const [selectedShareUserId, setSelectedShareUserId] = useState('');
  const [selectedShareRoleIds, setSelectedShareRoleIds] = useState([]);
  const [roleSearch, setRoleSearch] = useState('');
  const [selectedShareAccess, setSelectedShareAccess] = useState('read');
  const [savingShare, setSavingShare] = useState(false);

  // Per-item delete lock so double-clicks cannot fire duplicate DELETE requests
  const [deletingIds, setDeletingIds] = useState({});
  const deletingIdsRef = useRef(new Set());

  // Load active users & roles for sharing (uses in-memory cache across page switches)
  useEffect(() => {
    const headers = getAuthHeaders();
    fetchClient
      .get(`${API}/users`, { headers, params: { active_only: true, exclude_dummy: true } })
      .then((res) => setAllUsers(Array.isArray(res.data) ? res.data : []))
      .catch(() => {});
    fetchClient
      .get(`${API}/roles`, { headers })
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        setAllRoles(list.filter((r) => r.is_active !== false));
      })
      .catch(() => {});
  }, [getAuthHeaders]);

  // Fetch Drive items (instant from cache on tab switch; auto-invalidated on mutations)
  const fetchItems = useCallback(async ({ force = false } = {}) => {
    if (activeTab === 'logs') return;
    const reqParams = {
      parent_id: currentFolderId || undefined,
      search: search.trim() || undefined,
      scope: activeTab,
      owner_id: activeTab !== 'my_drive' && userFilter ? userFilter : undefined,
    };
    const cached = !force ? getCachedData('/file-management/items', reqParams) : undefined;
    if (cached) {
      setItems(cached.items || []);
      setBreadcrumbs(cached.breadcrumbs || []);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchClient.get(`${API}/file-management/items`, {
        headers: getAuthHeaders(),
        params: reqParams,
        ...(force ? { skipCache: true } : {}),
      });
      setItems(res.data?.items || []);
      setBreadcrumbs(res.data?.breadcrumbs || []);
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to load files');
    } finally {
      setLoading(false);
    }
  }, [activeTab, currentFolderId, search, userFilter, getAuthHeaders]);

  // Fetch Audit Logs
  const fetchLogs = useCallback(async ({ force = false } = {}) => {
    const reqParams = {
      action: logActionFilter === 'all' ? undefined : logActionFilter,
      user_id: userFilter || undefined,
      limit: 200,
    };
    const cached = !force ? getCachedData('/file-management/logs', reqParams) : undefined;
    if (cached) {
      setLogs(cached.logs || []);
      setLogsLoading(false);
      return;
    }
    setLogsLoading(true);
    try {
      const res = await fetchClient.get(`${API}/file-management/logs`, {
        headers: getAuthHeaders(),
        params: reqParams,
        ...(force ? { skipCache: true } : {}),
      });
      setLogs(res.data?.logs || []);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to load audit logs');
    } finally {
      setLogsLoading(false);
    }
  }, [logActionFilter, userFilter, getAuthHeaders]);

  const userFilterOptions = React.useMemo(() => {
    const map = new Map();
    (allUsers || []).forEach((u) => {
      if (!u?.id) return;
      const email = (u.email || '').toLowerCase();
      const name = (u.name || '').toLowerCase();
      if (email === 'dummy@oll.co' || email.includes('dummy') || name.includes('dummy')) return;
      map.set(u.id, { id: u.id, name: u.name || u.email || 'User', email: u.email || '' });
    });
    (items || []).forEach((it) => {
      if (!it?.owner_id || it.owner_id === 'system_hub' || it.is_virtual_hub) return;
      if (!map.has(it.owner_id)) {
        map.set(it.owner_id, { id: it.owner_id, name: it.owner_name || it.owner_email || 'User', email: it.owner_email || '' });
      }
    });
    (logs || []).forEach((l) => {
      if (!l?.user_id) return;
      if (!map.has(l.user_id)) {
        map.set(l.user_id, { id: l.user_id, name: l.user_name || l.user_email || 'User', email: l.user_email || '' });
      }
    });
    return Array.from(map.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [allUsers, items, logs]);

  useEffect(() => {
    if (activeTab === 'logs') {
      fetchLogs();
    } else {
      fetchItems();
    }
  }, [activeTab, fetchItems, fetchLogs]);

  // Create Folder
  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) {
      toast.error('Folder name is required');
      return;
    }
    setCreatingFolder(true);
    try {
      await fetchClient.post(
        `${API}/file-management/folders`,
        { name: newFolderName.trim(), parent_id: currentFolderId },
        { headers: getAuthHeaders() }
      );
      toast.success('Folder created');
      setShowNewFolderModal(false);
      setNewFolderName('');
      fetchItems();
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to create folder');
    } finally {
      setCreatingFolder(false);
    }
  };

  // Create Editable Text File
  const handleCreateFile = async (e) => {
    e.preventDefault();
    if (!newFileName.trim()) {
      toast.error('File name is required');
      return;
    }
    setCreatingFile(true);
    try {
      await fetchClient.post(
        `${API}/file-management/files/create`,
        {
          name: newFileName.trim(),
          parent_id: currentFolderId,
          content: newFileContent,
        },
        { headers: getAuthHeaders() }
      );
      toast.success('File created');
      setShowNewFileModal(false);
      setNewFileName('');
      setNewFileContent('');
      fetchItems();
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to create file');
    } finally {
      setCreatingFile(false);
    }
  };

  // Upload single/multiple files or entire folders to Cloudflare R2
  const uploadSelectedFiles = async (fileList, isFolderUpload = false) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setUploading(true);
    let successCount = 0;
    let firstError = null;
    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const sizeLabel = file.size >= 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`;
        setUploadProgressText(
          files.length > 1
            ? `Uploading ${i + 1}/${files.length} (${sizeLabel})...`
            : `Uploading "${file.name}" (${sizeLabel})...`
        );
        const fd = new FormData();
        fd.append('file', file);
        if (currentFolderId) fd.append('parent_id', currentFolderId);
        if (isFolderUpload && file.webkitRelativePath) {
          fd.append('relative_path', file.webkitRelativePath);
        }
        try {
          await fetchClient.post(`${API}/file-management/files/upload`, fd, {
            headers: getAuthHeaders(),
            timeout: 300000, // 5 min timeout for large R2 uploads
          });
          successCount += 1;
        } catch (err) {
          if (!firstError) {
            firstError = err?.response?.data?.detail || err?.message || 'Upload failed';
          }
        }
      }

      if (successCount > 0) {
        toast.success(
          files.length === 1
            ? `Uploaded "${files[0].name}"`
            : `Uploaded ${successCount} of ${files.length} file(s)`
        );
        fetchItems();
      }
      if (firstError) {
        toast.error(firstError);
      }
    } finally {
      setUploading(false);
      setUploadProgressText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleUploadFile = async (e) => {
    await uploadSelectedFiles(e.target.files, false);
  };

  const handleUploadFolder = async (e) => {
    await uploadSelectedFiles(e.target.files, true);
  };

  // Add Drive / External Link
  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!newLinkName.trim() || !newLinkUrl.trim()) {
      toast.error('Link title and URL are required');
      return;
    }
    setCreatingLink(true);
    try {
      await fetchClient.post(
        `${API}/file-management/links`,
        {
          name: newLinkName.trim(),
          url: newLinkUrl.trim(),
          description: newLinkDesc.trim(),
          parent_id: currentFolderId,
        },
        { headers: getAuthHeaders() }
      );
      toast.success('Drive link added');
      setShowAddLinkModal(false);
      setNewLinkName('');
      setNewLinkUrl('');
      setNewLinkDesc('');
      fetchItems();
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to add link');
    } finally {
      setCreatingLink(false);
    }
  };

  // Open Folder, Drive Link, or File
  const handleOpenItem = async (item) => {
    if (item.type === 'folder') {
      setFolderCanEditMap((prev) => ({ ...prev, [item.id]: item.can_edit !== false }));
      setCurrentFolderId(item.id);
      return;
    }
    const openHubUrlWithFallback = async (rawUrl, title) => {
      const win = window.open('', '_blank');
      if (win) {
        try {
          win.opener = null;
          win.document.title = title || 'Loading Document';
          win.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px;color:#334155;">Loading document…</p>';
        } catch {
          // ignore cross-context doc access issues
        }
      }
      const presentBlob = (blobData, mime, fallbackName) => {
        const isInline = mime === 'application/pdf' || mime.startsWith('image/') || mime.startsWith('text/');
        const typedBlob = new Blob([blobData], { type: mime });
        const blobUrl = URL.createObjectURL(typedBlob);
        if (isInline) {
          if (win) {
            win.location.replace(blobUrl);
          } else {
            window.open(blobUrl, '_blank', 'noopener,noreferrer');
          }
          return;
        }
        if (win) {
          try { win.close(); } catch {}
        }
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fallbackName || 'document';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      };

      try {
        const reqOpts = { headers: getAuthHeaders(), responseType: 'blob', skipCache: true, timeout: 60000 };
        const customInvMatch = rawUrl.match(/^\/api\/file-management\/hub\/custom-invoice\/([^/?#]+)/);
        if (customInvMatch) {
          const invoiceId = customInvMatch[1];
          let pdfRes;
          try {
            pdfRes = await fetchClient.get(`${API}/file-management/hub/custom-invoice/${invoiceId}`, reqOpts);
          } catch (hubErr) {
            if (hubErr?.response?.status === 404) {
              pdfRes = await fetchClient.get(`${API}/admin/custom-invoices/${invoiceId}/pdf`, reqOpts);
            } else {
              throw hubErr;
            }
          }
          presentBlob(pdfRes.data, 'application/pdf');
          return;
        }

        const brochureMatch = rawUrl.match(/^\/api\/file-management\/hub\/brochure\/([^/?#]+)/);
        if (brochureMatch) {
          const brochureId = brochureMatch[1];
          let pdfRes;
          try {
            pdfRes = await fetchClient.get(`${API}/file-management/hub/brochure/${brochureId}`, reqOpts);
          } catch (hubErr) {
            if (hubErr?.response?.status === 404) {
              let sid = brochureSchoolIdRef.current;
              if (!sid) {
                const namesRes = await fetchClient.get(`${API}/schools/names`, { headers: getAuthHeaders() });
                const list = Array.isArray(namesRes.data) ? namesRes.data : (namesRes.data?.schools || []);
                sid = list[0]?.id || '';
                if (sid) brochureSchoolIdRef.current = sid;
              }
              if (!sid) {
                throw new Error('No school record available for brochure preview');
              }
              pdfRes = await fetchClient.get(
                `${API}/schools/${sid}/brochures/${brochureId}/preview?raw=true`,
                reqOpts,
              );
            } else {
              throw hubErr;
            }
          }
          presentBlob(pdfRes.data, 'application/pdf');
          return;
        }

        if (PROXY_URL_RE.test(rawUrl)) {
          const normalized = normalizeVendorUrl(rawUrl);
          const proxyRes = await fetchClient.get(`${API}/proxy/file`, {
            ...reqOpts,
            params: { url: normalized },
          });
          const mime = await detectBlobMime(proxyRes.data, proxyRes.headers?.['content-type'], normalized);
          const rawTail = normalized.split('?')[0].split('/').pop() || '';
          presentBlob(proxyRes.data, mime, title || rawTail || 'document');
          return;
        }

        if (win) {
          try { win.close(); } catch {}
        }
        window.open(resolveHubRedirectUrl(rawUrl), '_blank', 'noopener,noreferrer');
      } catch (err) {
        if (win) {
          try { win.close(); } catch {}
        }
        toast.error(await extractBlobError(err));
      }
    };

    if (item.type === 'link') {
      if (item.is_virtual_hub && item.external_url) {
        const rawUrl = String(item.external_url).trim();
        if (isHubBlobHandled(rawUrl)) {
          await openHubUrlWithFallback(rawUrl, item.name);
        } else {
          window.open(resolveHubRedirectUrl(rawUrl), '_blank', 'noopener,noreferrer');
        }
        return;
      }
      try {
        const res = await fetchClient.get(`${API}/file-management/items/${item.id}`, {
          headers: getAuthHeaders(),
          skipCache: true,
        });
        const targetUrl = String(res.data?.external_url || item.external_url || '').trim();
        if (targetUrl) {
          if (isHubBlobHandled(targetUrl)) {
            await openHubUrlWithFallback(targetUrl, item.name);
          } else {
            window.open(resolveHubRedirectUrl(targetUrl), '_blank', 'noopener,noreferrer');
          }
        }
      } catch (err) {
        toast.error(err?.response?.data?.detail || 'Failed to open link');
      }
      return;
    }
    clearPreviewState();
    setFileLoading(true);
    setActiveFile(item);
    try {
      const res = await fetchClient.get(`${API}/file-management/items/${item.id}`, {
        headers: getAuthHeaders(),
        skipCache: true,
      });
      const full = res.data;
      setActiveFile(full);
      setEditFileName(full.name || '');
      setEditFileContent(full.text_content ?? '');

      const kind = detectPreviewKind(full);
      setPreviewKind(kind);

      if (['pdf', 'image', 'video', 'audio'].includes(kind)) {
        try {
          const blobRes = await fetchClient.get(
            `${API}/file-management/items/${full.id}/download`,
            {
              headers: getAuthHeaders(),
              params: { inline: true },
              responseType: 'blob',
              skipCache: true,
              timeout: 180000,
            }
          );
          const resolvedMime =
            full.mime_type && full.mime_type !== 'application/octet-stream'
              ? full.mime_type
              : guessMimeFromName(full.name, blobRes.data?.type || 'application/octet-stream');
          const typedBlob = new Blob([blobRes.data], { type: resolvedMime });
          const objectUrl = URL.createObjectURL(typedBlob);
          previewUrlRef.current = objectUrl;
          setPreviewUrl(objectUrl);
        } catch (previewErr) {
          setPreviewError(previewErr?.response?.data?.detail || 'Unable to load inline preview.');
        }
      } else if (kind === 'docx' || kind === 'spreadsheet') {
        try {
          const docRes = await fetchClient.get(
            `${API}/file-management/items/${full.id}/preview-doc`,
            {
              headers: getAuthHeaders(),
              skipCache: true,
            }
          );
          setPreviewDocData(docRes.data);
          setPreviewSheetIndex(0);
        } catch (previewErr) {
          setPreviewError(previewErr?.response?.data?.detail || 'Unable to render document preview.');
        }
      }
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to open file');
      setActiveFile(null);
    } finally {
      setFileLoading(false);
    }
  };

  // Save File Edits
  const handleSaveFileEdits = async () => {
    if (!activeFile) return;
    setSavingFile(true);
    try {
      const res = await fetchClient.put(
        `${API}/file-management/items/${activeFile.id}`,
        {
          name: editFileName.trim() || activeFile.name,
          content: activeFile.is_editable_text ? editFileContent : undefined,
        },
        { headers: getAuthHeaders() }
      );
      setActiveFile(res.data);
      toast.success('File saved');
      fetchItems();
    } catch (err) {
      toast.error(err?.response?.data?.detail || err?.message || 'Failed to save changes');
    } finally {
      setSavingFile(false);
    }
  };

  // Download File
  const handleDownloadFile = async (item) => {
    try {
      const res = await fetchClient.get(`${API}/file-management/items/${item.id}/download`, {
        headers: getAuthHeaders(),
        responseType: 'blob',
        skipCache: true,
        timeout: 180000,
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloading "${item.name}"`);
    } catch (err) {
      let detail = err?.response?.data?.detail || err?.message;
      if (err?.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const parsed = JSON.parse(text);
          if (parsed?.detail) detail = parsed.detail;
        } catch {
          // ignore non-JSON blob
        }
      }
      toast.error(detail || 'Failed to download file');
    }
  };

  // Rename Item
  const openRenameModal = (item) => {
    setRenameTarget(item);
    setRenameValue(item.name || '');
  };

  const handleConfirmRename = async (e) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setSavingRename(true);
    try {
      await fetchClient.put(
        `${API}/file-management/items/${renameTarget.id}`,
        { name: renameValue.trim() },
        { headers: getAuthHeaders() }
      );
      toast.success('Renamed successfully');
      setRenameTarget(null);
      fetchItems();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Rename failed');
    } finally {
      setSavingRename(false);
    }
  };

  // Delete Item
  const handleDeleteItem = async (item) => {
    if (!item?.id || deletingIdsRef.current.has(item.id)) return;
    const msg =
      item.type === 'folder'
        ? `Delete folder "${item.name}" and everything inside it?`
        : item.type === 'link'
        ? `Remove drive link "${item.name}"?`
        : `Permanently delete file "${item.name}"?`;
    if (!window.confirm(msg)) return;
    if (deletingIdsRef.current.has(item.id)) return;
    deletingIdsRef.current.add(item.id);
    setDeletingIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      await fetchClient.delete(`${API}/file-management/items/${item.id}`, {
        headers: getAuthHeaders(),
      });
      toast.success(`Deleted "${item.name}"`);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      if (activeFile?.id === item.id) setActiveFile(null);
      fetchItems({ force: true });
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Delete failed');
    } finally {
      deletingIdsRef.current.delete(item.id);
      setDeletingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  // Share / Access Management
  const openShareModal = (item) => {
    setShareTarget(item);
    const normalized = (item.permissions || []).map((p) => ({
      ...p,
      target_type: p.target_type || (p.role_id && !p.user_id ? 'role' : 'user'),
      access: item.is_virtual_hub ? 'read' : (p.access || 'read'),
    }));
    setSharePermissions(normalized);
    setShareTargetType('user');
    setSelectedShareUserId('');
    setSelectedShareRoleIds([]);
    setRoleSearch('');
    setSelectedShareAccess('read');
  };

  const handleAddShareUser = () => {
    if (!selectedShareUserId) {
      toast.error('Please select a user');
      return;
    }
    const targetUser = allUsers.find((u) => u.id === selectedShareUserId);
    if (!targetUser) return;
    const accessVal = shareTarget?.is_virtual_hub ? 'read' : selectedShareAccess;
    setSharePermissions((prev) => {
      const filtered = prev.filter((p) => !(p.target_type !== 'role' && p.user_id === targetUser.id));
      return [
        ...filtered,
        {
          target_type: 'user',
          user_id: targetUser.id,
          user_name: targetUser.name || targetUser.email,
          user_email: targetUser.email || '',
          access: accessVal,
        },
      ];
    });
    setSelectedShareUserId('');
  };

  const toggleRoleInSelection = (roleId) => {
    setSelectedShareRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]
    );
  };

  const handleAddShareRoles = (explicitRoleIds = null) => {
    const idsToAdd = Array.isArray(explicitRoleIds) ? explicitRoleIds : selectedShareRoleIds;
    if (!idsToAdd || idsToAdd.length === 0) {
      toast.error('Please select at least one role');
      return;
    }
    const accessVal = shareTarget?.is_virtual_hub ? 'read' : selectedShareAccess;
    const idSet = new Set(idsToAdd);
    const additions = [];
    if (idSet.has('*')) {
      additions.push({
        target_type: 'role',
        role_id: '*',
        role_name: 'All Roles',
        access: accessVal,
      });
    } else {
      allRoles.forEach((r) => {
        if (idSet.has(r.id)) {
          additions.push({
            target_type: 'role',
            role_id: r.id,
            role_name: (r.name || '').trim(),
            access: accessVal,
          });
        }
      });
    }
    if (additions.length === 0) return;
    setSharePermissions((prev) => {
      const addingIds = new Set(additions.map((a) => a.role_id));
      const filtered = prev.filter((p) => !(p.target_type === 'role' && addingIds.has(p.role_id)));
      return [...filtered, ...additions];
    });
    setSelectedShareRoleIds([]);
  };

  const handleSavePermissions = async () => {
    if (!shareTarget) return;
    let finalPermissions = [...sharePermissions];
    const accessVal = shareTarget?.is_virtual_hub ? 'read' : selectedShareAccess;
    if (selectedShareUserId) {
      const targetUser = allUsers.find((u) => u.id === selectedShareUserId);
      if (targetUser) {
        finalPermissions = [
          ...finalPermissions.filter((p) => !(p.target_type !== 'role' && p.user_id === targetUser.id)),
          {
            target_type: 'user',
            user_id: targetUser.id,
            user_name: targetUser.name || targetUser.email,
            user_email: targetUser.email || '',
            access: accessVal,
          },
        ];
      }
    }
    if (selectedShareRoleIds.length > 0) {
      const pendingRoleIds = new Set(selectedShareRoleIds);
      const roleAdditions = pendingRoleIds.has('*')
        ? [{ target_type: 'role', role_id: '*', role_name: 'All Roles', access: accessVal }]
        : allRoles
            .filter((r) => pendingRoleIds.has(r.id))
            .map((r) => ({ target_type: 'role', role_id: r.id, role_name: (r.name || '').trim(), access: accessVal }));
      const addingSet = new Set(roleAdditions.map((a) => a.role_id));
      finalPermissions = [
        ...finalPermissions.filter((p) => !(p.target_type === 'role' && addingSet.has(p.role_id))),
        ...roleAdditions,
      ];
    }

    setSavingShare(true);
    try {
      await fetchClient.put(
        `${API}/file-management/items/${shareTarget.id}/permissions`,
        { permissions: finalPermissions },
        { headers: getAuthHeaders() }
      );
      toast.success('Access permissions updated');
      setShareTarget(null);
      fetchItems({ force: true });
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Failed to update permissions');
    } finally {
      setSavingShare(false);
    }
  };

  const renderAccessBadge = (item) => {
    if (item.is_virtual_hub) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
          <ExternalLink className="w-2.5 h-2.5" /> {item.source_label || 'Admin Hub Redirect'}
        </span>
      );
    }
    if (isAdmin && !item.can_edit) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
          <Lock className="w-2.5 h-2.5" /> Admin (Read Only)
        </span>
      );
    }
    if (isAdmin && item.can_edit) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
          <Shield className="w-2.5 h-2.5" /> Owner (R/W)
        </span>
      );
    }
    if (item.can_edit) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <Edit3 className="w-2.5 h-2.5" /> Read &amp; Write
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
        <Lock className="w-2.5 h-2.5" /> Read Only
      </span>
    );
  };

  return (
    <AdminLayout title="File Management">
      <div className="space-y-4">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-black text-[#0A1F44]">File Management</h1>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Organize folders &amp; files, manage Read / Edit permissions, and audit every read &amp; write in MongoDB.
            </p>
          </div>

          {/* Scope Tabs */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {[
              { id: 'all', label: 'All Files' },
              { id: 'my_drive', label: 'My Drive' },
              { id: 'shared', label: 'Shared With Me' },
              { id: 'logs', label: 'Activity Logs', icon: History },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  if (t.id !== 'logs') setCurrentFolderId(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  activeTab === t.id
                    ? 'bg-[#1E3A5F] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.icon && <t.icon className="w-3.5 h-3.5" />}
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {activeTab === 'logs' ? (
          /* ── MongoDB Read/Write Activity Logs Tab ── */
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-800">File Management Audit Logs (MongoDB)</h2>
                <p className="text-xs text-slate-500">Every file &amp; folder read/write operation is recorded with user &amp; timestamp.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={userFilter}
                  onChange={(e) => setUserFilter(e.target.value)}
                  className="h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold text-slate-700 max-w-[200px]"
                  title="Filter logs by user"
                  data-testid="fm-logs-user-filter"
                >
                  <option value="">All Users</option>
                  {userFilterOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                {['all', 'read', 'write'].map((act) => (
                  <button
                    key={act}
                    type="button"
                    onClick={() => setLogActionFilter(act)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase border transition ${
                      logActionFilter === act
                        ? 'bg-[#1E3A5F] text-white border-[#1E3A5F]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {act}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => fetchLogs({ force: true })}
                  className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                  title="Refresh logs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {logsLoading ? (
              <div className="py-16 text-center text-slate-400 text-sm">Loading activity logs...</div>
            ) : logs.length === 0 ? (
              <div className="py-16 text-center text-slate-400 text-sm">No read/write logs recorded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
                      <th className="px-4 py-2.5">Timestamp</th>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Operation</th>
                      <th className="px-4 py-2.5">Item</th>
                      <th className="px-4 py-2.5">Storage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-800">{log.user_name}</div>
                          <div className="text-[10px] text-slate-400">{log.user_email}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              log.action === 'write'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">
                          {log.operation}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold text-slate-800">{log.item_name}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400 uppercase">({log.item_type})</span>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="text-[11px] text-slate-600">
                            {log.storage_backend === 'cloudflare_r2'
                              ? 'Cloudflare R2'
                              : log.storage_backend === 'external_link'
                              ? 'External Link'
                              : 'Local Fallback'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ── Drive Workspace ── */
          <>
            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
              {/* Breadcrumbs */}
              <div className="flex items-center gap-1 text-xs font-semibold text-slate-600 flex-wrap">
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(null)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-100 text-[#1E3A5F]"
                >
                  <Home className="w-3.5 h-3.5" /> Drive
                </button>
                {breadcrumbs.map((b) => (
                  <React.Fragment key={b.id}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(b.id)}
                      className="px-2 py-1 rounded-lg hover:bg-slate-100 text-slate-800"
                    >
                      {b.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              {/* Search & Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search files & folders..."
                    className="h-8 pl-8 pr-3 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 w-48"
                  />
                </div>

                {activeTab !== 'my_drive' && !currentFolderId?.startsWith('__hub__') && (
                  <select
                    value={userFilter}
                    onChange={(e) => setUserFilter(e.target.value)}
                    className="h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold text-slate-700 max-w-[190px]"
                    title="Filter by user who added folder/file"
                    data-testid="fm-items-user-filter"
                  >
                    <option value="">All Users (Added By)</option>
                    {userFilterOptions.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                )}

                {currentFolderCanEdit ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowNewFolderModal(true)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-amber-500" /> New Folder
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowNewFileModal(true)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <FilePlus className="w-3.5 h-3.5 text-blue-600" /> New File
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowAddLinkModal(true)}
                      className="h-8 px-3 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-xs font-semibold text-purple-700 inline-flex items-center gap-1.5"
                      data-testid="fm-add-drive-link-btn"
                    >
                      <Link2 className="w-3.5 h-3.5 text-purple-600" /> Add Drive Link
                    </button>

                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      onChange={handleUploadFile}
                      className="hidden"
                    />
                    <input
                      ref={folderInputRef}
                      type="file"
                      webkitdirectory=""
                      directory=""
                      multiple
                      onChange={handleUploadFolder}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => folderInputRef.current?.click()}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                      title="Upload an entire folder with its files & subfolders to Cloudflare R2"
                    >
                      <FolderUp className="w-3.5 h-3.5 text-emerald-600" /> Upload Folder
                    </button>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="h-8 px-3.5 rounded-lg bg-[#D63031] hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" /> {uploading ? (uploadProgressText || 'Uploading...') : 'Upload File'}
                    </button>
                  </>
                ) : currentFolderId?.startsWith('__hub__') ? (
                  <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-800">
                    <ExternalLink className="w-3.5 h-3.5" /> Central Documents Hub (Cloudinary / EC2 · Not in R2)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800">
                    <Lock className="w-3.5 h-3.5" /> Read-only folder
                  </span>
                )}

                <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 ${viewMode === 'grid' ? 'bg-slate-100 text-[#1E3A5F]' : 'text-slate-400'}`}
                    title="Grid View"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 ${viewMode === 'list' ? 'bg-slate-100 text-[#1E3A5F]' : 'text-slate-400'}`}
                    title="List View"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => fetchItems({ force: true })}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-500"
                  title="Refresh"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Items Area */}
            {loading ? (
              <div className="py-20 text-center text-slate-400 text-sm bg-white rounded-2xl border border-slate-200">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#1E3A5F]" />
                Loading drive...
              </div>
            ) : items.length === 0 ? (
              <div className="py-20 text-center bg-white rounded-2xl border border-dashed border-slate-300">
                <Folder className="w-12 h-12 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">This folder is empty</p>
                <p className="text-xs text-slate-400 mt-1">
                  Create a new folder, create a text file, or upload a file to get started.
                </p>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between"
                  >
                    <div>
                      <div
                        onClick={() => handleOpenItem(item)}
                        className="flex items-start gap-3 cursor-pointer group"
                      >
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            item.type === 'folder'
                              ? 'bg-amber-50 text-amber-500 border border-amber-200'
                              : item.type === 'link'
                              ? 'bg-purple-50 text-purple-600 border border-purple-200'
                              : 'bg-blue-50 text-blue-600 border border-blue-200'
                          }`}
                        >
                          {item.type === 'folder' ? (
                            <Folder className="w-5 h-5" />
                          ) : item.type === 'link' ? (
                            <Link2 className="w-5 h-5" />
                          ) : (
                            <FileText className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3
                            className="text-sm font-bold text-slate-800 truncate group-hover:text-indigo-600"
                            title={item.name}
                          >
                            {item.name}
                          </h3>
                          <p className="text-[11px] text-slate-500 truncate">
                            By {item.owner_name || 'User'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-3 flex-wrap">
                        {renderAccessBadge(item)}
                        <span className="text-[10px] text-slate-400">
                          {item.type === 'file'
                            ? formatBytes(item.size_bytes)
                            : item.type === 'link'
                            ? (item.is_virtual_hub ? 'Redirect' : 'Drive Link')
                            : 'Folder'}
                        </span>
                      </div>

                      {(item.permissions || []).length > 0 && (
                        <div className="mt-2 inline-flex items-center gap-1 text-[10px] text-slate-500">
                          <Users className="w-3 h-3" /> Shared with {formatSharedSummary(item.permissions)}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenItem(item)}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1"
                      >
                        {item.type === 'link' ? (
                          <>
                            <ExternalLink className="w-3.5 h-3.5" /> Open Link
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" /> {item.type === 'folder' ? 'Open' : 'View'}
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1">
                        {item.type === 'file' && (
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(item)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                            title="Download"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {item.can_edit && (
                          <button
                            type="button"
                            onClick={() => openRenameModal(item)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                            title="Rename"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {item.can_manage_access && (
                          <button
                            type="button"
                            onClick={() => openShareModal(item)}
                            className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50"
                            title="Manage Access"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {item.can_manage_access && !item.is_virtual_hub && (
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item)}
                            disabled={Boolean(deletingIds[item.id])}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed"
                            title={deletingIds[item.id] ? 'Deleting...' : 'Delete'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
                        <th className="px-4 py-2.5">Name</th>
                        <th className="px-4 py-2.5">Owner</th>
                        <th className="px-4 py-2.5">Your Access</th>
                        <th className="px-4 py-2.5">Shared</th>
                        <th className="px-4 py-2.5">Size</th>
                        <th className="px-4 py-2.5">Modified</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => handleOpenItem(item)}
                              className="inline-flex items-center gap-2 font-semibold text-slate-800 hover:text-indigo-600"
                            >
                              {item.type === 'folder' ? (
                                <Folder className="w-4 h-4 text-amber-500" />
                              ) : item.type === 'link' ? (
                                <Link2 className="w-4 h-4 text-purple-600" />
                              ) : (
                                <FileText className="w-4 h-4 text-blue-600" />
                              )}
                              <span>{item.name}</span>
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{item.owner_name}</td>
                          <td className="px-4 py-2.5">{renderAccessBadge(item)}</td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {(item.permissions || []).length > 0
                              ? formatSharedSummary(item.permissions)
                              : item.is_virtual_hub
                              ? 'Admins Only'
                              : 'Private'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {item.type === 'file'
                              ? formatBytes(item.size_bytes)
                              : item.type === 'link'
                              ? (item.is_virtual_hub ? 'Redirect' : 'Drive Link')
                              : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                            {formatDateTime(item.updated_at)}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {item.type === 'link' && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenItem(item)}
                                  className="p-1.5 rounded text-purple-600 hover:bg-purple-50"
                                  title="Open External Link"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {item.type === 'file' && (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadFile(item)}
                                  className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
                                  title="Download"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {item.can_edit && (
                                <button
                                  type="button"
                                  onClick={() => openRenameModal(item)}
                                  className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
                                  title="Rename"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {item.can_manage_access && (
                                <button
                                  type="button"
                                  onClick={() => openShareModal(item)}
                                  className="p-1.5 rounded text-indigo-600 hover:bg-indigo-50"
                                  title="Manage Access"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {item.can_manage_access && !item.is_virtual_hub && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(item)}
                                  disabled={Boolean(deletingIds[item.id])}
                                  className="p-1.5 rounded text-rose-500 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed"
                                  title={deletingIds[item.id] ? 'Deleting...' : 'Delete'}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ── New Folder Modal ── */}
      <Dialog open={showNewFolderModal} onOpenChange={setShowNewFolderModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Create New Folder</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Folder Name</label>
              <Input
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. School Proposals 2026"
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowNewFolderModal(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creatingFolder} className="bg-[#1E3A5F] hover:bg-[#0F203E]">
                {creatingFolder ? 'Creating...' : 'Create Folder'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── New Text File Modal ── */}
      <Dialog open={showNewFileModal} onOpenChange={setShowNewFileModal}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Create New Document</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateFile} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">File Name</label>
              <Input
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="e.g. meeting-notes.txt"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Content</label>
              <Textarea
                rows={8}
                value={newFileContent}
                onChange={(e) => setNewFileContent(e.target.value)}
                placeholder="Write content here..."
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowNewFileModal(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creatingFile} className="bg-[#1E3A5F] hover:bg-[#0F203E]">
                {creatingFile ? 'Creating...' : 'Create File'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Add Drive / External Link Modal ── */}
      <Dialog open={showAddLinkModal} onOpenChange={setShowAddLinkModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-purple-600" /> Add Drive Link
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateLink} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Title / Name *</label>
              <Input
                value={newLinkName}
                onChange={(e) => setNewLinkName(e.target.value)}
                placeholder="e.g. Robotics Curriculum Drive Folder"
                autoFocus
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Drive / External URL *</label>
              <Input
                type="url"
                value={newLinkUrl}
                onChange={(e) => setNewLinkUrl(e.target.value)}
                placeholder="https://drive.google.com/..."
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Description (optional)</label>
              <Textarea
                rows={3}
                value={newLinkDesc}
                onChange={(e) => setNewLinkDesc(e.target.value)}
                placeholder="Brief note about what this link contains..."
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowAddLinkModal(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creatingLink} className="bg-purple-600 hover:bg-purple-700 text-white">
                {creatingLink ? 'Saving...' : 'Add Link'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Rename Modal ── */}
      <Dialog open={!!renameTarget} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              Rename {renameTarget?.type === 'folder' ? 'Folder' : renameTarget?.type === 'link' ? 'Link' : 'File'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleConfirmRename} className="space-y-4">
            <Input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingRename} className="bg-[#1E3A5F]">
                {savingRename ? 'Saving...' : 'Save Name'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── File Viewer / Editor Modal (Google Drive-style inline preview) ── */}
      <Dialog
        open={!!activeFile}
        onOpenChange={(open) => {
          if (!open) {
            clearPreviewState();
            setActiveFile(null);
          }
        }}
      >
        <DialogContent
          className={
            ['pdf', 'image', 'video', 'docx', 'spreadsheet'].includes(previewKind)
              ? 'max-w-5xl w-[95vw] max-h-[92vh] overflow-y-auto'
              : 'max-w-2xl max-h-[90vh] overflow-y-auto'
          }
        >
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 pr-6">
              <span className="truncate">{activeFile?.name}</span>
              {activeFile && renderAccessBadge(activeFile)}
            </DialogTitle>
          </DialogHeader>
          {fileLoading ? (
            <div className="py-16 text-center text-slate-400 text-sm">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#1E3A5F]" />
              Loading preview...
            </div>
          ) : activeFile ? (
            <div className="space-y-3">
              <div className="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-4">
                  <span>Owner: <strong>{activeFile.owner_name}</strong></span>
                  <span>Size: <strong>{formatBytes(activeFile.size_bytes)}</strong></span>
                  <span>Type: <strong>{activeFile.mime_type || 'file'}</strong></span>
                </div>
                {previewKind === 'image' && previewUrl && (
                  <div className="inline-flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.max(25, z - 25))}
                      className="p-1 rounded hover:bg-white text-slate-600"
                      title="Zoom out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 text-[11px] font-semibold text-slate-700">{imageZoom}%</span>
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.min(300, z + 25))}
                      className="p-1 rounded hover:bg-white text-slate-600"
                      title="Zoom in"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {previewKind === 'text' ? (
                <>
                  {activeFile.can_edit && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">File Name</label>
                      <Input
                        value={editFileName}
                        onChange={(e) => setEditFileName(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Content {activeFile.can_edit ? '(Editable)' : '(Read Only)'}
                    </label>
                    <Textarea
                      rows={14}
                      value={editFileContent}
                      readOnly={!activeFile.can_edit}
                      onChange={(e) => setEditFileContent(e.target.value)}
                      className={`font-mono text-xs ${!activeFile.can_edit ? 'bg-slate-50 cursor-default' : ''}`}
                    />
                  </div>
                </>
              ) : previewKind === 'pdf' && previewUrl ? (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <iframe
                    src={previewUrl}
                    title={activeFile.name}
                    className="w-full h-[66vh] bg-white"
                  />
                </div>
              ) : previewKind === 'image' && previewUrl ? (
                <div className="rounded-xl border border-slate-200 bg-slate-900/95 p-4 overflow-auto max-h-[66vh] flex items-center justify-center">
                  <img
                    src={previewUrl}
                    alt={activeFile.name}
                    style={{ width: `${imageZoom}%`, maxWidth: imageZoom <= 100 ? '100%' : 'none' }}
                    className="rounded shadow-lg object-contain transition-all"
                  />
                </div>
              ) : previewKind === 'video' && previewUrl ? (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-black flex items-center justify-center">
                  <video controls src={previewUrl} className="w-full max-h-[65vh]" />
                </div>
              ) : previewKind === 'audio' && previewUrl ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-center">
                  <FileText className="w-10 h-10 text-indigo-500 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">{activeFile.name}</p>
                  <audio controls src={previewUrl} className="w-full" />
                </div>
              ) : previewKind === 'docx' && previewDocData ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 max-h-[65vh] overflow-y-auto shadow-inner space-y-3">
                  {(previewDocData.paragraphs || []).length === 0 &&
                  (previewDocData.tables || []).length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-8">Document appears empty.</p>
                  ) : (
                    <>
                      {(previewDocData.paragraphs || []).map((p, idx) => (
                        <p key={idx} className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                          {p}
                        </p>
                      ))}
                      {(previewDocData.tables || []).map((tbl, tIdx) => (
                        <div key={tIdx} className="overflow-x-auto pt-2">
                          <table className="w-full text-xs border border-slate-200 border-collapse">
                            <tbody>
                              {tbl.map((row, rIdx) => (
                                <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-50 font-semibold' : ''}>
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx} className="border border-slate-200 px-2.5 py-1.5 text-slate-700">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              ) : previewKind === 'spreadsheet' && previewDocData?.sheets ? (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {previewDocData.sheets.length > 1 && (
                    <div className="flex items-center gap-1 bg-slate-50 border-b border-slate-200 px-2 py-1.5 overflow-x-auto">
                      {previewDocData.sheets.map((sh, idx) => (
                        <button
                          key={sh.name}
                          type="button"
                          onClick={() => setPreviewSheetIndex(idx)}
                          className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                            previewSheetIndex === idx
                              ? 'bg-[#1E3A5F] text-white'
                              : 'text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          {sh.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="overflow-auto max-h-[60vh]">
                    {(() => {
                      const activeSheet = previewDocData.sheets[previewSheetIndex] || { rows: [] };
                      if (!activeSheet.rows || activeSheet.rows.length === 0) {
                        return <div className="py-10 text-center text-xs text-slate-400">Empty sheet</div>;
                      }
                      return (
                        <table className="w-full text-xs text-left border-collapse">
                          <tbody>
                            {activeSheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={rIdx === 0 ? 'bg-slate-100 font-bold text-slate-800 sticky top-0' : 'hover:bg-slate-50'}
                              >
                                <td className="border border-slate-200 px-2 py-1 text-[10px] text-slate-400 bg-slate-50 w-10 text-center">
                                  {rIdx + 1}
                                </td>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="border border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-3">
                  <FileText className="w-10 h-10 text-blue-500 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">{activeFile.name}</p>
                  <p className="text-xs text-slate-500">
                    {previewError || `Preview not supported for this file format (${activeFile.mime_type || 'application/octet-stream'}). Download to open locally.`}
                  </p>
                  <Button
                    type="button"
                    onClick={() => handleDownloadFile(activeFile)}
                    className="bg-[#1E3A5F] hover:bg-[#0F203E]"
                  >
                    <Download className="w-4 h-4 mr-1.5" /> Download File
                  </Button>
                </div>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    clearPreviewState();
                    setActiveFile(null);
                  }}
                >
                  Close
                </Button>
                {previewUrl && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.open(previewUrl, '_blank', 'noopener,noreferrer')}
                  >
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Open in New Tab
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => handleDownloadFile(activeFile)}>
                  <Download className="w-3.5 h-3.5 mr-1.5" /> Download
                </Button>
                {previewKind === 'text' && activeFile.can_edit && (
                  <Button
                    type="button"
                    disabled={savingFile}
                    onClick={handleSaveFileEdits}
                    className="bg-[#1E3A5F] hover:bg-[#0F203E]"
                  >
                    <Save className="w-3.5 h-3.5 mr-1.5" /> {savingFile ? 'Saving...' : 'Save Changes'}
                  </Button>
                )}
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ── Share / Access Management Modal ── */}
      <Dialog open={!!shareTarget} onOpenChange={(open) => !open && setShareTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Manage Access — {shareTarget?.name}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100 text-xs text-indigo-800 flex items-start gap-2">
              <Shield className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {shareTarget?.is_virtual_hub ? (
                  <>
                    Grant <strong>Read-Only</strong> access to specific people or an entire role (e.g. <strong>Relationship Manager</strong>). Sharing <strong>Central Documents Hub</strong> grants access to all folders inside it; sharing a subfolder grants access only to that folder.
                  </>
                ) : (
                  <>
                    Share with individual users or directly with a <strong>Role</strong> (everyone assigned that role gets access). Admins automatically have <strong>Read-Only</strong> access to view all files and folders.
                  </>
                )}
              </span>
            </div>

            {/* Mode Toggle: Person vs Role */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setShareTargetType('user')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  shareTargetType === 'user'
                    ? 'bg-white text-[#1E3A5F] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                data-testid="fm-share-mode-user"
              >
                <Users className="w-3.5 h-3.5" /> Specific Person
              </button>
              <button
                type="button"
                onClick={() => setShareTargetType('role')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  shareTargetType === 'role'
                    ? 'bg-white text-[#1E3A5F] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                data-testid="fm-share-mode-role"
              >
                <Shield className="w-3.5 h-3.5" /> By Role (Team Role)
              </button>
            </div>

            {/* Add Person or Role(s) Row */}
            {shareTargetType === 'user' ? (
              <div className="flex flex-wrap gap-2">
                <UserPicker
                  users={allUsers.filter((u) => u.id !== shareTarget?.owner_id)}
                  value={selectedShareUserId}
                  onChange={setSelectedShareUserId}
                  showSelfShortcut={false}
                  placeholder="Select or type user name/email..."
                  compact
                  className="flex-1 min-w-[200px]"
                  testid="fm-share-user-picker"
                />

                {shareTarget?.is_virtual_hub ? (
                  <span className="h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-semibold text-slate-600 inline-flex items-center">
                    Read Only
                  </span>
                ) : (
                  <select
                    value={selectedShareAccess}
                    onChange={(e) => setSelectedShareAccess(e.target.value)}
                    className="h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold"
                  >
                    <option value="read">Read Only</option>
                    <option value="write">Can Edit (Read &amp; Write)</option>
                  </select>
                )}

                <Button
                  type="button"
                  onClick={handleAddShareUser}
                  className="h-9 bg-[#1E3A5F]"
                  data-testid="fm-share-add-btn"
                >
                  Add
                </Button>
              </div>
            ) : (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={roleSearch}
                    onChange={(e) => setRoleSearch(e.target.value)}
                    placeholder="Filter roles..."
                    className="flex-1 min-w-[140px] h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddShareRoles(['*'])}
                    className="h-8 px-2.5 rounded-lg text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-700"
                    data-testid="fm-share-all-roles-btn"
                  >
                    + All Roles
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const q = roleSearch.trim().toLowerCase();
                      const visibleIds = allRoles
                        .filter((r) => !q || (r.name || '').toLowerCase().includes(q))
                        .map((r) => r.id);
                      setSelectedShareRoleIds(visibleIds);
                    }}
                    className="h-8 px-2 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  >
                    Select All
                  </button>
                  {selectedShareRoleIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedShareRoleIds([])}
                      className="h-8 px-2 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div
                  className="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto bg-white p-2 rounded-lg border border-slate-200"
                  data-testid="fm-share-role-select"
                >
                  {allRoles
                    .filter((r) => {
                      const q = roleSearch.trim().toLowerCase();
                      return !q || (r.name || '').toLowerCase().includes(q);
                    })
                    .map((r) => {
                      const checked = selectedShareRoleIds.includes(r.id);
                      const alreadyShared = sharePermissions.some(
                        (p) => p.target_type === 'role' && p.role_id === r.id
                      );
                      return (
                        <label
                          key={r.id}
                          className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs cursor-pointer transition ${
                            checked ? 'bg-indigo-50 text-indigo-800 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRoleInSelection(r.id)}
                            className="rounded border-slate-300 text-[#1E3A5F]"
                          />
                          <span className="truncate">{r.name}</span>
                          {alreadyShared && (
                            <span className="ml-auto text-[9px] text-emerald-600 font-bold">Added</span>
                          )}
                        </label>
                      );
                    })}
                </div>

                <div className="flex items-center justify-between gap-2">
                  {shareTarget?.is_virtual_hub ? (
                    <span className="h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold text-slate-600 inline-flex items-center">
                      Read Only
                    </span>
                  ) : (
                    <select
                      value={selectedShareAccess}
                      onChange={(e) => setSelectedShareAccess(e.target.value)}
                      className="h-8 px-2.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold"
                    >
                      <option value="read">Read Only</option>
                      <option value="write">Can Edit (Read &amp; Write)</option>
                    </select>
                  )}

                  <Button
                    type="button"
                    onClick={() => handleAddShareRoles()}
                    disabled={selectedShareRoleIds.length === 0}
                    className="h-8 bg-[#1E3A5F]"
                    data-testid="fm-share-add-btn"
                  >
                    Add Selected ({selectedShareRoleIds.length})
                  </Button>
                </div>
              </div>
            )}

            {/* Current Shared Users & Roles List */}
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {sharePermissions.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">
                  {shareTarget?.is_virtual_hub
                    ? 'Restricted to Admins only right now. Add a user or role above to grant access.'
                    : 'Not shared with any other users or roles yet (Owner full access; Admins read-only).'}
                </p>
              ) : (
                sharePermissions.map((perm) => {
                  const isRole = perm.target_type === 'role' || (perm.role_id && !perm.user_id);
                  const permKey = isRole ? `role:${perm.role_id || perm.role_name}` : `user:${perm.user_id}`;
                  const matchesPerm = (p) => {
                    const pIsRole = p.target_type === 'role' || (p.role_id && !p.user_id);
                    if (isRole !== pIsRole) return false;
                    return isRole ? (p.role_id || p.role_name) === (perm.role_id || perm.role_name) : p.user_id === perm.user_id;
                  };
                  return (
                    <div
                      key={permKey}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {isRole && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold uppercase shrink-0">
                              <Shield className="w-2.5 h-2.5" /> Role
                            </span>
                          )}
                          <div className="text-xs font-semibold text-slate-800 truncate">
                            {isRole ? perm.role_name : perm.user_name}
                          </div>
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {isRole ? 'All active users with this role' : perm.user_email}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {shareTarget?.is_virtual_hub ? (
                          <span className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-md">
                            Read Only
                          </span>
                        ) : (
                          <select
                            value={perm.access}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setSharePermissions((prev) =>
                                prev.map((p) => (matchesPerm(p) ? { ...p, access: nextVal } : p))
                              );
                            }}
                            className="h-7 px-2 text-[11px] font-semibold border border-slate-200 rounded-md bg-white"
                          >
                            <option value="read">Read Only</option>
                            <option value="write">Read &amp; Write</option>
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSharePermissions((prev) => prev.filter((p) => !matchesPerm(p)))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600"
                          title="Remove access"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShareTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={savingShare}
                onClick={handleSavePermissions}
                className="bg-[#1E3A5F] hover:bg-[#0F203E]"
              >
                <Check className="w-3.5 h-3.5 mr-1.5" /> {savingShare ? 'Saving...' : 'Save Access'}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
