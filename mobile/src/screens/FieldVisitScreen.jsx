import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
  Image,
  RefreshControl,
  Platform,
  Linking,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { COLORS } from '../theme/colors';
import { api } from '../services/api';

// Constants kept in sync with Web App (AdminFieldReports.jsx)
const BOARDS = ['CBSE', 'ICSE', 'IB', 'IGCSE', 'State Board', 'Other'];
const STUDENT_BUCKETS = ['<200', '200-500', '500-1000', '1000-2000', '2000+'];
const FEES_BUCKETS = ['<₹25k', '₹25k-50k', '₹50k-1L', '₹1L-2L', '₹2L+'];
const SCHOOL_CONTACT_ROLES = [
  'Principal',
  'Director',
  'Trustee / Owner',
  'Vice Principal',
  'Coordinator',
  'Primary Coordinator',
  'Secondary Coordinator',
  'Computer Teacher',
  'Teacher',
  'Head of Department',
  'Accounts',
  'Admin',
  'Other',
];
const OLL_PRODUCTS = [
  { id: 'Robotics Foundations - Individual Kit+Book', label: 'Robotics Foundations - Individual Kit+Book' },
  { id: 'Robotics Foundations - Individual Kit with Teacher', label: 'Robotics Foundations - Individual Kit with Teacher' },
  { id: 'Robotics Foundations - Package Lab + Book', label: 'Robotics Foundations - Package Lab + Book' },
  { id: 'Robotics Foundations - Lab + Book with Teacher', label: 'Robotics Foundations - Lab + Book with Teacher' },
  { id: 'Robotics Foundations - Only Lab Kit', label: 'Robotics Foundations - Only Lab Kit' },
  { id: 'Future Skills - ICT Books', label: 'Future Skills - ICT Books' },
  { id: 'Entrepreneurship & Financial Literacy Bootcamp', label: 'Entrepreneurship & Financial Literacy Bootcamp' },
  { id: 'Atal', label: 'Atal (ATL)' },
  { id: 'After school - School Managed Robo Club', label: 'After School - School Managed Robo Club' },
  { id: 'After school - OLL Managed Robo Club', label: 'After School - OLL Managed Robo Club' },
  { id: 'Advance Robotics', label: 'Advance Robotics' },
  { id: 'Grade 9&10 ICSE', label: 'Grade 9&10 ICSE' },
  { id: 'Computational Thinking & AI', label: 'Computational Thinking & AI' },
  { id: 'Composite', label: 'Composite' },
];
const LEGACY_PRODUCT_LABELS = {
  robotics_lab: 'Robotics Lab Setup',
  individual_kit: 'Individual Robotics Kit',
  stem_curriculum: 'STEM Curriculum Integration',
  after_school: 'After School Program',
  teacher_training: 'Teacher Training',
  future_skills: 'Future Skills (AI/Coding)',
  exhibition: 'Robotics Exhibition',
  competition: 'Robotics Competition',
  techfest_iit_bombay: 'Techfest, IIT Bombay',
};
const FALLBACK_CITIES = [
  { id: 'mumbai', name: 'Mumbai', state: 'Maharashtra' },
  { id: 'pune', name: 'Pune', state: 'Maharashtra' },
  { id: 'thane', name: 'Thane', state: 'Maharashtra' },
  { id: 'navi-mumbai', name: 'Navi Mumbai', state: 'Maharashtra' },
  { id: 'nagpur', name: 'Nagpur', state: 'Maharashtra' },
  { id: 'nashik', name: 'Nashik', state: 'Maharashtra' },
  { id: 'delhi', name: 'New Delhi', state: 'Delhi' },
  { id: 'bangalore', name: 'Bangalore', state: 'Karnataka' },
  { id: 'hyderabad', name: 'Hyderabad', state: 'Telangana' },
  { id: 'chennai', name: 'Chennai', state: 'Tamil Nadu' },
  { id: 'ahmedabad', name: 'Ahmedabad', state: 'Gujarat' },
  { id: 'surat', name: 'Surat', state: 'Gujarat' },
  { id: 'jaipur', name: 'Jaipur', state: 'Rajasthan' },
  { id: 'kolkata', name: 'Kolkata', state: 'West Bengal' },
  { id: 'indore', name: 'Indore', state: 'Madhya Pradesh' },
  { id: 'lucknow', name: 'Lucknow', state: 'Uttar Pradesh' },
  { id: 'noida', name: 'Noida', state: 'Uttar Pradesh' },
  { id: 'gurugram', name: 'Gurugram', state: 'Haryana' },
];
let cachedCitiesList = null;
const EMAIL_TEMPLATES = [
  {
    id: 'intro',
    label: 'Introduction — OLL Program',
    subject: 'Great meeting you — quick intro to OLL',
    body: 'Hi {name},\n\nGreat meeting you today at {school}. As promised, here is a quick brief on the OLL program — Robotics + AI curriculum, teacher training, and hands-on kits for your students.\n\nHappy to schedule a quick demo at your convenience. Please let me know a time that works.\n\nBest,\n{sender}',
  },
  {
    id: 'proposal',
    label: 'Proposal Follow-up',
    subject: 'OLL Proposal for {school}',
    body: 'Hi {name},\n\nThank you for the discussion today. Please find attached our detailed proposal for {school}. It covers the program scope, pricing, and rollout plan.\n\nHappy to walk you through the specifics on a quick call.\n\nBest,\n{sender}',
  },
  {
    id: 'nudge',
    label: 'Gentle Nudge',
    subject: 'Following up on our conversation',
    body: 'Hi {name},\n\nHope you had a great week! Just wanted to check in on our conversation about the OLL program at {school}. Would love to hear your thoughts and answer any questions.\n\nBest,\n{sender}',
  },
];

const emptyContact = () => ({ name: '', phone: '', email: '', role: '' });

const emptyVisitForm = () => ({
  school_name: '',
  city: '',
  board: '',
  student_count: '',
  fees_range: '',
  has_robotics: '',
  robotics_provider: '',
  contacts: [emptyContact()],
  notes: '',
  met_with: '',
  got_entry: '',
  lead_interested: '',
  followup_mode: 'online',
  products_interested: [],
  book_samples_given: '',
  book_samples_qty: '',
  photo_url: null,
  latitude: null,
  longitude: null,
  location_label: '',
});

const formatDate = (isoString) => {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return isoString;
  }
};

const formatTime = (isoString) => {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return isoString;
  }
};

const getInitials = (name) => {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const getProductLabel = (pid) =>
  OLL_PRODUCTS.find((p) => p.id === pid)?.label || LEGACY_PRODUCT_LABELS[pid] || pid;

const toRad = (deg) => (deg * Math.PI) / 180;

// Great-circle Haversine distance in kilometers matching backend _haversine_km
function haversineKm(aLat, aLon, bLat, bLon) {
  if (![aLat, aLon, bLat, bLon].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return 0;
  }
  const R = 6371.0;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const la1 = toRad(aLat);
  const la2 = toRad(bLat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const x = Math.min(
    1,
    Math.max(0, sinDLat * sinDLat + Math.cos(la1) * Math.cos(la2) * sinDLon * sinDLon)
  );
  return Math.round(2 * R * Math.asin(Math.sqrt(x)) * 100) / 100;
}

// Compute field-day route distance in km: check-in -> school visits in order -> check-out
function getReportDistanceKm(report) {
  if (!report) return 0;
  const pts = [];
  const pushPoint = (node) => {
    if (!node) return;
    const lat = typeof node.latitude === 'string' ? parseFloat(node.latitude) : node.latitude;
    const lon = typeof node.longitude === 'string' ? parseFloat(node.longitude) : node.longitude;
    if (
      typeof lat === 'number' &&
      typeof lon === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      !(lat === 0 && lon === 0)
    ) {
      pts.push([lat, lon]);
    }
  };
  pushPoint(report.check_in);
  (report.school_visits || []).forEach(pushPoint);
  pushPoint(report.check_out);

  if (pts.length >= 2) {
    let total = 0;
    for (let i = 1; i < pts.length; i += 1) {
      total += haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    return Math.round(total * 100) / 100;
  }
  const serverKm = Number(report.distance_km || 0);
  return Number.isFinite(serverKm) ? Math.round(serverKm * 100) / 100 : 0;
}

const dayKey = (iso) => (iso ? String(iso).slice(0, 10) : '');

const formatDayHeading = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
};

const formatMonthDisplay = (ym) => {
  if (!ym || !ym.includes('-')) return ym;
  const [y, m] = ym.split('-').map(Number);
  try {
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return ym;
  }
};

const shiftMonthIso = (ym, delta) => {
  const [y, m] = (ym || new Date().toISOString().slice(0, 7)).split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// Parse numeric or EXIF DMS coordinate values (e.g. [19, 4, 32.1] or "19/1,4/1,32/1")
function parseExifDms(val, ref) {
  let deg = null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    deg = val;
  } else if (Array.isArray(val) && val.length >= 3) {
    const nums = val.map((n) => Number(n));
    if (nums.every((n) => Number.isFinite(n))) {
      deg = Math.abs(nums[0]) + nums[1] / 60 + nums[2] / 3600;
      if (nums[0] < 0) deg = -deg;
    }
  } else if (typeof val === 'string' && val.trim()) {
    const trimmed = val.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      deg = parseFloat(trimmed);
    } else {
      const parts = trimmed.split(/[,;\s]+/).filter(Boolean).map((part) => {
        if (part.includes('/')) {
          const [num, den] = part.split('/').map(Number);
          return den ? num / den : NaN;
        }
        return Number(part);
      });
      if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
        deg = Math.abs(parts[0]) + parts[1] / 60 + parts[2] / 3600;
        if (parts[0] < 0) deg = -deg;
      }
    }
  }
  if (deg === null || !Number.isFinite(deg)) return null;
  const r = String(ref || '').trim().toUpperCase();
  if ((r === 'S' || r === 'W') && deg > 0) deg = -deg;
  return deg;
}

function extractExifCoords(exif) {
  if (!exif || typeof exif !== 'object') return null;
  const lat = parseExifDms(exif.GPSLatitude, exif.GPSLatitudeRef);
  const lon = parseExifDms(exif.GPSLongitude, exif.GPSLongitudeRef);
  if (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    !(lat === 0 && lon === 0)
  ) {
    return { latitude: lat, longitude: lon };
  }
  return null;
}

async function reverseGeocodeCoords(lat, lon) {
  let city = '';
  let label = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&zoom=16&addressdetails=1&lat=${lat}&lon=${lon}`,
      { headers: { Accept: 'application/json' } }
    );
    if (resp.ok) {
      const json = await resp.json();
      const addr = json.address || {};
      city = addr.city || addr.town || addr.village || addr.state_district || addr.county || '';
      const area = addr.neighbourhood || addr.suburb || addr.road || addr.quarter || '';
      const shortLabel = [area, city, addr.state].filter(Boolean).join(', ');
      if (shortLabel) label = shortLabel;
      else if (json.display_name) label = json.display_name;
    }
  } catch {
    // Offline fallback stays coordinate label
  }
  return { city, location_label: label };
}

async function fetchIpLocationFallback() {
  const endpoints = [
    async () => {
      const r = await fetch('https://ipwho.is/', { headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && d.success !== false && d.latitude != null && d.longitude != null) {
        return {
          latitude: Number(d.latitude),
          longitude: Number(d.longitude),
          city: d.city || '',
          region: d.region || '',
        };
      }
      return null;
    },
    async () => {
      const r = await fetch('https://get.geojs.io/v1/ip/geo.json', {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && d.latitude != null && d.longitude != null) {
        return {
          latitude: parseFloat(d.latitude),
          longitude: parseFloat(d.longitude),
          city: d.city || '',
          region: d.region || '',
        };
      }
      return null;
    },
    async () => {
      const r = await fetch('https://ipapi.co/json/', { headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && d.latitude != null && d.longitude != null) {
        return {
          latitude: Number(d.latitude),
          longitude: Number(d.longitude),
          city: d.city || '',
          region: d.region || '',
        };
      }
      return null;
    },
  ];
  for (const fn of endpoints) {
    try {
      const res = await fn();
      if (
        res &&
        Number.isFinite(res.latitude) &&
        Number.isFinite(res.longitude) &&
        !(res.latitude === 0 && res.longitude === 0)
      ) {
        return res;
      }
    } catch {
      // Try next provider
    }
  }
  return null;
}

// Multi-layer location auto-detection: browser/RN GPS -> photo EXIF GPS -> IP geolocation
async function captureLocationAndAddress(photoAsset = null) {
  let coords = null;
  let source = 'gps';

  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;
  if (geo && typeof geo.getCurrentPosition === 'function') {
    try {
      coords = await new Promise((resolve, reject) => {
        geo.getCurrentPosition(
          (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
          (err) => {
            geo.getCurrentPosition(
              (pos2) =>
                resolve({ latitude: pos2.coords.latitude, longitude: pos2.coords.longitude }),
              (err2) => reject(err2 || err),
              { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 }
            );
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );
      });
      source = 'gps';
    } catch {
      coords = null;
    }
  }

  if (!coords && photoAsset?.exif) {
    const exifCoords = extractExifCoords(photoAsset.exif);
    if (exifCoords) {
      coords = exifCoords;
      source = 'exif';
    }
  }

  let fallbackCity = '';
  let fallbackRegion = '';
  if (!coords) {
    const ipLoc = await fetchIpLocationFallback();
    if (ipLoc) {
      coords = { latitude: ipLoc.latitude, longitude: ipLoc.longitude };
      fallbackCity = ipLoc.city || '';
      fallbackRegion = ipLoc.region || '';
      source = 'ip';
    }
  }

  if (!coords) {
    throw new Error('Could not detect location automatically. Please select City below.');
  }

  const geoInfo = await reverseGeocodeCoords(coords.latitude, coords.longitude);
  const city = geoInfo.city || fallbackCity || '';
  const defaultArea = [fallbackCity, fallbackRegion].filter(Boolean).join(', ');
  const location_label =
    geoInfo.location_label && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(geoInfo.location_label)
      ? geoInfo.location_label
      : defaultArea || geoInfo.location_label;

  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    city,
    location_label,
    source,
  };
}

function VisitBadgeChip({ label, tone = 'slate' }) {
  const toneMap = {
    slate: { bg: '#F1F5F9', border: '#E2E8F0', text: '#475569' },
    blue: { bg: '#DBEAFE', border: '#BFDBFE', text: '#1D4ED8' },
    red: { bg: '#FEE2E2', border: '#FECACA', text: '#C82020' },
    amber: { bg: '#FEF3C7', border: '#FDE68A', text: '#B45309' },
    indigo: { bg: '#EEF2FF', border: '#C7D2FE', text: '#4338CA' },
  };
  const palette = toneMap[tone] || toneMap.slate;
  return (
    <View
      style={[
        styles.visitBadgeChip,
        { backgroundColor: palette.bg, borderColor: palette.border },
      ]}
    >
      <Text style={[styles.visitBadgeChipText, { color: palette.text }]}>{label}</Text>
    </View>
  );
}

function YesNoToggle({ value, onChange, yesLabel = 'YES', noLabel = 'NO' }) {
  return (
    <View style={styles.toggleRow}>
      <TouchableOpacity
        activeOpacity={0.8}
        style={[styles.toggleBtn, value === 'yes' && styles.toggleBtnActive]}
        onPress={() => onChange('yes')}
      >
        <Ionicons
          name="checkmark-circle"
          size={14}
          color={value === 'yes' ? '#FFFFFF' : '#64748B'}
          style={{ marginRight: 5 }}
        />
        <Text
          style={[
            styles.toggleBtnText,
            value === 'yes' && styles.toggleBtnTextActive,
          ]}
        >
          {yesLabel}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.8}
        style={[styles.toggleBtn, value === 'no' && styles.toggleBtnActiveRed]}
        onPress={() => onChange('no')}
      >
        <Ionicons
          name="close-circle"
          size={14}
          color={value === 'no' ? '#FFFFFF' : '#64748B'}
          style={{ marginRight: 5 }}
        />
        <Text
          style={[
            styles.toggleBtnText,
            value === 'no' && styles.toggleBtnTextActive,
          ]}
        >
          {noLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

/**
 * Renders an uploaded photo card with the logged-in user's name, email,
 * timestamp, location label, and notes directly below it.
 */
function PhotoCardWithUserAttached({
  photoUrl,
  userName,
  userEmail,
  timestamp,
  locationLabel,
  notes,
  tagLabel = 'Check-in Photo',
  onPressImage,
}) {
  const initials = getInitials(userName || userEmail || 'U');

  return (
    <View style={styles.attachedCardContainer}>
      <View style={styles.attachedCardHeader}>
        <View style={styles.attachedTagPill}>
          <Feather name="camera" size={11} color="#2563EB" style={{ marginRight: 4 }} />
          <Text style={styles.attachedTagText}>{tagLabel}</Text>
        </View>
      </View>

      <TouchableOpacity
        activeOpacity={0.9}
        onPress={onPressImage}
        style={styles.attachedImageWrapper}
      >
        <Image source={{ uri: photoUrl }} style={styles.attachedImage} resizeMode="cover" />
        <View style={styles.zoomPill}>
          <Feather name="maximize-2" size={11} color="#FFFFFF" />
        </View>
      </TouchableOpacity>

      <View style={styles.attachedUserBar}>
        <View style={styles.attachedUserRow}>
          <View style={styles.attachedAvatar}>
            <Text style={styles.attachedAvatarText}>{initials}</Text>
          </View>
          <View style={{ flex: 1, marginLeft: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.attachedUserName}>{userName || 'Field Member'}</Text>
              <View style={styles.verifiedCheckCircle}>
                <Ionicons name="checkmark" size={9} color="#FFFFFF" />
              </View>
            </View>
            {userEmail ? (
              <Text style={styles.attachedUserEmail} numberOfLines={1}>
                {userEmail}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.attachedMetaGrid}>
          {timestamp ? (
            <View style={styles.attachedMetaItem}>
              <Feather name="clock" size={11} color="#64748B" style={{ marginRight: 4 }} />
              <Text style={styles.attachedMetaText}>
                {formatDate(timestamp)} • {formatTime(timestamp)}
              </Text>
            </View>
          ) : null}
          {locationLabel ? (
            <View style={styles.attachedMetaItem}>
              <Feather name="map-pin" size={11} color="#64748B" style={{ marginRight: 4 }} />
              <Text style={styles.attachedMetaText} numberOfLines={1}>
                {locationLabel}
              </Text>
            </View>
          ) : null}
        </View>

        {notes ? (
          <View style={styles.attachedNotesBox}>
            <Text style={styles.attachedNotesText}>"{notes}"</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function FieldVisitScreen({ user, onBackToChat, onOpenSchoolInCrm }) {
  // Sub-tabs matching Web-Admin: My Field Day | Reports | Calendar
  const [subTab, setSubTab] = useState('field_day'); // 'field_day' | 'reports' | 'calendar'

  const [reports, setReports] = useState([]);
  const [activeReport, setActiveReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Cities dropdown dataset from /api/cities
  const [citiesList, setCitiesList] = useState(() => cachedCitiesList || FALLBACK_CITIES);
  const [cityPickerVisible, setCityPickerVisible] = useState(false);
  const [citySearchQuery, setCitySearchQuery] = useState('');

  // Check-In Form / Modal states (Camera ONLY — no gallery)
  const [checkinModalVisible, setCheckinModalVisible] = useState(false);
  const [locationLabel, setLocationLabel] = useState('');
  const [checkinCoords, setCheckinCoords] = useState({ latitude: null, longitude: null });
  const [isDetectingCheckinLoc, setIsDetectingCheckinLoc] = useState(false);
  const [checkinNotes, setCheckinNotes] = useState('');
  const [selectedImageUri, setSelectedImageUri] = useState(null);
  const [selectedImageAsset, setSelectedImageAsset] = useState(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [uploadedCloudinaryUrl, setUploadedCloudinaryUrl] = useState(null);
  const [isSubmittingCheckin, setIsSubmittingCheckin] = useState(false);

  // School Visit Modal states (Full Web App Form)
  const [visitModalVisible, setVisitModalVisible] = useState(false);
  const [editingVisitId, setEditingVisitId] = useState(null);
  const [editingReportId, setEditingReportId] = useState(null);
  const [visitForm, setVisitForm] = useState(emptyVisitForm());
  const [visitPhotoLocalUri, setVisitPhotoLocalUri] = useState(null);
  const [isUploadingVisitPhoto, setIsUploadingVisitPhoto] = useState(false);
  const [isCapturingLocation, setIsCapturingLocation] = useState(false);
  const [isSubmittingVisit, setIsSubmittingVisit] = useState(false);

  // Inline Action Points (pre-save) matching Web App
  const [followupDate, setFollowupDate] = useState('');
  const [followupNote, setFollowupNote] = useState('');
  const [wantEmail, setWantEmail] = useState(false);
  const [emailTpl, setEmailTpl] = useState(EMAIL_TEMPLATES[0].id);
  const [emailTo, setEmailTo] = useState('');

  // Role picker modal for contact row
  const [rolePickerIdx, setRolePickerIdx] = useState(null);

  // View Details Modal
  const [viewVisitModal, setViewVisitModal] = useState({
    visible: false,
    reportId: null,
    visit: null,
  });

  // Meeting Note Modal (matching Web App)
  const [meetingModal, setMeetingModal] = useState({
    visible: false,
    reportId: null,
    visitId: null,
    schoolName: '',
  });
  const [meetingForm, setMeetingForm] = useState({
    report: '',
    product_problems: '',
    next_step: '',
  });
  const [isSubmittingMeeting, setIsSubmittingMeeting] = useState(false);

  // Check Out Modal states
  const [checkoutModalVisible, setCheckoutModalVisible] = useState(false);
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [isSubmittingCheckout, setIsSubmittingCheckout] = useState(false);

  // Fullscreen Image preview
  const [previewImageModal, setPreviewImageModal] = useState({
    visible: false,
    url: null,
    title: '',
  });

  const currentUserId = user?.id || user?.user_id || user?._id || null;
  const currentUserName = user?.name || user?.full_name || user?.email || 'Field Member';
  const currentUserEmail = user?.email || '';
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';

  // Reports & Calendar filters matching Web-Admin (AdminFieldReports.jsx)
  const [monthFilter, setMonthFilter] = useState(() => new Date().toISOString().slice(0, 7));
  const [userFilter, setUserFilter] = useState('all');
  const [expandedDays, setExpandedDays] = useState({});
  const [selectedCalDay, setSelectedCalDay] = useState(null);

  // Strict user-level filter for "My Field Day" (and permissions check)
  const isOwnReport = useCallback(
    (r) => {
      if (!r) return false;
      if (currentUserId && r.user_id) {
        return String(r.user_id) === String(currentUserId);
      }
      if (currentUserEmail && r.user_email) {
        return r.user_email.toLowerCase() === currentUserEmail.toLowerCase();
      }
      return false;
    },
    [currentUserId, currentUserEmail]
  );

  const canDeleteReport = useCallback(
    (r) => isAdmin || isOwnReport(r),
    [isAdmin, isOwnReport]
  );

  const loadReports = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.fetchFieldReports();
      if (res.success && Array.isArray(res.reports)) {
        setReports(res.reports);
        const mine = res.reports.filter(isOwnReport);
        const openReport = mine.find((r) => !r.check_out);
        setActiveReport(openReport || null);
      }
    } catch (err) {
      console.error('[FieldVisitScreen] Error fetching field reports:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isOwnReport]);

  // Derived Reports & Calendar memos matching Web-Admin
  const teamUsers = useMemo(
    () => [
      ...new Map(
        reports.map((r) => [
          r.user_id,
          { id: r.user_id, name: r.user_name || r.user_email || 'Team Member' },
        ])
      ).values(),
    ],
    [reports]
  );

  const filteredReports = useMemo(
    () =>
      reports.filter((r) => {
        const key = dayKey(r.check_in?.at || r.created_at);
        if (!key.startsWith(monthFilter)) return false;
        if (userFilter !== 'all' && r.user_id !== userFilter) return false;
        return true;
      }),
    [reports, monthFilter, userFilter]
  );

  const groupedByDay = useMemo(() => {
    const byDay = {};
    filteredReports.forEach((r) => {
      const d = dayKey(r.check_in?.at || r.created_at);
      (byDay[d] = byDay[d] || []).push(r);
    });
    return Object.entries(byDay).sort(([a], [b]) => b.localeCompare(a));
  }, [filteredReports]);

  const groupedByUser = useMemo(() => {
    const byUser = {};
    filteredReports.forEach((r) => {
      const uid = r.user_id || 'unknown';
      const name = r.user_name || r.user_email || 'Unknown user';
      if (!byUser[uid]) byUser[uid] = { uid, name, reports: [] };
      byUser[uid].reports.push(r);
    });
    const arr = Object.values(byUser).map((u) => {
      const daysSet = new Set();
      let visits = 0;
      let entries = 0;
      let interested = 0;
      let km = 0;
      const byDay = {};
      u.reports.forEach((r) => {
        const d = dayKey(r.check_in?.at || r.created_at);
        daysSet.add(d);
        km += getReportDistanceKm(r);
        (r.school_visits || []).forEach((v) => {
          visits += 1;
          if (v.got_entry === 'yes') entries += 1;
          if (v.lead_interested === 'yes') interested += 1;
        });
        (byDay[d] = byDay[d] || []).push(r);
      });
      return {
        ...u,
        kpis: {
          days: daysSet.size,
          visits,
          entries,
          interested,
          km: Math.round(km * 100) / 100,
        },
        days: Object.entries(byDay).sort(([a], [b]) => b.localeCompare(a)),
      };
    });
    arr.sort((a, b) => b.kpis.visits - a.kpis.visits || a.name.localeCompare(b.name));
    return arr;
  }, [filteredReports]);

  const kpis = useMemo(() => {
    const daysSet = new Set();
    let visits = 0;
    let entries = 0;
    let interested = 0;
    let km = 0;
    filteredReports.forEach((r) => {
      daysSet.add(dayKey(r.check_in?.at || r.created_at));
      km += getReportDistanceKm(r);
      (r.school_visits || []).forEach((v) => {
        visits += 1;
        if (v.got_entry === 'yes') entries += 1;
        if (v.lead_interested === 'yes') interested += 1;
      });
    });
    return {
      days: daysSet.size,
      visits,
      entries,
      interested,
      km: Math.round(km * 100) / 100,
    };
  }, [filteredReports]);

  const calendarCells = useMemo(() => {
    const [y, m] = monthFilter.split('-').map(Number);
    const firstDay = new Date(y, m - 1, 1);
    const lastDate = new Date(y, m, 0).getDate();
    const startCol = (firstDay.getDay() + 6) % 7; // Mon-first matching Web-Admin
    const byDay = {};
    filteredReports.forEach((r) => {
      const d = dayKey(r.check_in?.at || r.created_at);
      if (!d.startsWith(monthFilter)) return;
      (byDay[d] = byDay[d] || []).push(r);
    });
    const cells = [];
    for (let i = 0; i < startCol; i += 1) cells.push({ empty: true, key: `e-${i}` });
    for (let d = 1; d <= lastDate; d += 1) {
      const dk = `${monthFilter}-${String(d).padStart(2, '0')}`;
      const dayReports = byDay[dk] || [];
      const visits = dayReports.reduce((n, r) => n + (r.school_visits?.length || 0), 0);
      const userInitials = [
        ...new Set(dayReports.map((r) => r.user_name).filter(Boolean)),
      ]
        .slice(0, 3)
        .map((name) => getInitials(name));
      cells.push({ empty: false, key: dk, dk, d, dayReports, visits, userInitials });
    }
    return cells;
  }, [monthFilter, filteredReports]);

  const handleDeleteCheckin = (r) => {
    if (!canDeleteReport(r)) {
      Alert.alert('Access Denied', 'You can only delete your own check-ins.');
      return;
    }
    Alert.alert(
      'Delete Check-In',
      `Delete the entire check-in session${r.user_name ? ` by ${r.user_name}` : ''}? All ${
        r.school_visits?.length || 0
      } school visit(s) will be removed.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await api.deleteFieldReport(r.id);
            if (res.success) {
              setReports((prev) => prev.filter((item) => item.id !== r.id));
              if (activeReport?.id === r.id) setActiveReport(null);
            } else {
              Alert.alert('Error', res.error || 'Failed to delete check-in');
            }
          },
        },
      ]
    );
  };

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useEffect(() => {
    if (cachedCitiesList && cachedCitiesList.length > 0) {
      setCitiesList(cachedCitiesList);
      return;
    }
    if (typeof api?.fetchCities === 'function') {
      api.fetchCities().then((res) => {
        if (res?.success && Array.isArray(res.cities) && res.cities.length > 0) {
          cachedCitiesList = res.cities;
          setCitiesList(res.cities);
        }
      }).catch(() => {});
    }
  }, []);

  const filteredCitiesList = useMemo(() => {
    const q = (citySearchQuery || '').trim().toLowerCase();
    if (!q) return citiesList.slice(0, 40);
    return citiesList
      .filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.state || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [citiesList, citySearchQuery]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadReports();
  }, [loadReports]);

  // Strict Camera-only capture helper (no gallery access; allowsEditing=false keeps GPS EXIF)
  const launchCameraOnly = async (permissionMsg) => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Camera Permission Required', permissionMsg);
      return null;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      exif: true,
      quality: 0.8,
    });
    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }
    return result.assets[0];
  };

  const handleDetectCheckinLocation = async (assetOverride = null, silent = false) => {
    setIsDetectingCheckinLoc(true);
    try {
      const loc = await captureLocationAndAddress(assetOverride || selectedImageAsset);
      setCheckinCoords({ latitude: loc.latitude, longitude: loc.longitude });
      setLocationLabel(loc.location_label || loc.city || '');
      return loc;
    } catch (err) {
      if (!silent) {
        Alert.alert(
          'Location Unavailable',
          err?.message || 'Could not auto-detect location. You can type your location manually.'
        );
      }
      return null;
    } finally {
      setIsDetectingCheckinLoc(false);
    }
  };

  // Check-In: Click Photo (camera only) -> capture GPS/EXIF + upload -> show confirmation modal
  const handlePickCheckinCameraPhoto = async (openModalAfter = true) => {
    try {
      const asset = await launchCameraOnly(
        'Please allow camera access to click your field day check-in photo.'
      );
      if (!asset) return;

      setSelectedImageUri(asset.uri);
      setSelectedImageAsset(asset);
      setUploadedCloudinaryUrl(null);
      if (openModalAfter) {
        setCheckinModalVisible(true);
      }

      handleDetectCheckinLocation(asset, true);

      setIsUploadingPhoto(true);
      const uploadRes = await api.uploadPhotoToCloudinary(asset);
      setIsUploadingPhoto(false);

      if (uploadRes.success && uploadRes.url) {
        setUploadedCloudinaryUrl(uploadRes.url);
      } else {
        Alert.alert('Upload Error', uploadRes.error || 'Failed to upload check-in photo');
      }
    } catch (err) {
      setIsUploadingPhoto(false);
      Alert.alert('Camera Error', err.message || 'Unable to open camera');
    }
  };

  const handleSubmitCheckin = async () => {
    if (!uploadedCloudinaryUrl && !selectedImageUri) {
      Alert.alert('Photo Required', 'Please click a live camera photo to start your field day.');
      return;
    }

    setIsSubmittingCheckin(true);
    let finalPhotoUrl = uploadedCloudinaryUrl;

    if (!finalPhotoUrl && selectedImageAsset) {
      setIsUploadingPhoto(true);
      const uploadRes = await api.uploadPhotoToCloudinary(selectedImageAsset);
      setIsUploadingPhoto(false);
      if (uploadRes.success && uploadRes.url) {
        finalPhotoUrl = uploadRes.url;
      } else {
        setIsSubmittingCheckin(false);
        Alert.alert('Upload Error', uploadRes.error || 'Photo upload failed.');
        return;
      }
    }

    let finalLat = checkinCoords.latitude;
    let finalLon = checkinCoords.longitude;
    let finalLabel = locationLabel.trim();
    if (finalLat == null || finalLon == null) {
      const detected = await handleDetectCheckinLocation(selectedImageAsset, true);
      if (detected) {
        finalLat = detected.latitude;
        finalLon = detected.longitude;
        if (!finalLabel) finalLabel = detected.location_label || detected.city || '';
      }
    }

    const checkinData = {
      photo_url: finalPhotoUrl || selectedImageUri,
      location_label: finalLabel || 'Field Check-In',
      latitude: finalLat,
      longitude: finalLon,
      notes: checkinNotes.trim(),
    };

    const res = await api.createFieldCheckin(checkinData);
    setIsSubmittingCheckin(false);

    if (res.success && res.report) {
      setActiveReport(res.report);
      setReports((prev) => [res.report, ...prev]);
      setCheckinModalVisible(false);
      setSelectedImageUri(null);
      setSelectedImageAsset(null);
      setUploadedCloudinaryUrl(null);
      setCheckinNotes('');
      setLocationLabel('');
      setCheckinCoords({ latitude: null, longitude: null });
      Alert.alert('Checked In!', `Field Day started for ${currentUserName}.`);
    } else {
      Alert.alert('Check-In Failed', res.error || 'Could not save check-in.');
    }
  };

  // School Visit Form helpers (matching Web AdminFieldReports.jsx)
  const resetVisitModalState = () => {
    setEditingVisitId(null);
    setEditingReportId(null);
    setVisitForm(emptyVisitForm());
    setVisitPhotoLocalUri(null);
    setCityPickerVisible(false);
    setCitySearchQuery('');
    setFollowupDate('');
    setFollowupNote('');
    setWantEmail(false);
    setEmailTpl(EMAIL_TEMPLATES[0].id);
    setEmailTo('');
  };

  const handleCaptureVisitLocation = useCallback(
    async (silent = false, photoAsset = null) => {
      setIsCapturingLocation(true);
      try {
        const loc = await captureLocationAndAddress(photoAsset);
        setVisitForm((prev) => ({
          ...prev,
          latitude: loc.latitude,
          longitude: loc.longitude,
          city: (!silent || !prev.city) ? (loc.city || prev.city) : prev.city,
          location_label: (!silent || !prev.location_label)
            ? (loc.location_label || prev.location_label)
            : prev.location_label,
        }));
      } catch (err) {
        if (!silent) {
          Alert.alert(
            'Location Unavailable',
            err?.message || 'Could not auto-detect location. Please select City below.'
          );
        }
      } finally {
        setIsCapturingLocation(false);
      }
    },
    []
  );

  const openNewVisitModal = async (capturePhotoFirst = true) => {
    resetVisitModalState();
    let capturedAsset = null;
    if (capturePhotoFirst) {
      try {
        const asset = await launchCameraOnly(
          'Please enable camera access to click a school visit photo.'
        );
        if (asset) {
          capturedAsset = asset;
          setVisitPhotoLocalUri(asset.uri);
          setVisitModalVisible(true);
          // Auto-detect city & location immediately using GPS/EXIF/IP
          handleCaptureVisitLocation(true, asset);
          setIsUploadingVisitPhoto(true);
          const uploadRes = await api.uploadPhotoToCloudinary(asset);
          setIsUploadingVisitPhoto(false);
          if (uploadRes.success && uploadRes.url) {
            setVisitForm((prev) => ({ ...prev, photo_url: uploadRes.url }));
          } else {
            Alert.alert('Upload Error', uploadRes.error || 'Failed to upload visit photo');
          }
          return;
        }
      } catch {
        setIsUploadingVisitPhoto(false);
      }
    }
    setVisitModalVisible(true);
    handleCaptureVisitLocation(true, capturedAsset);
  };

  const openEditVisitModal = (reportId, visit) => {
    setEditingVisitId(visit.id);
    setEditingReportId(reportId);
    setVisitForm({
      ...emptyVisitForm(),
      ...visit,
      followup_mode: visit.followup_mode || 'online',
      book_samples_given: visit.book_samples_given || '',
      book_samples_qty:
        visit.book_samples_qty != null ? String(visit.book_samples_qty) : '',
      contacts:
        Array.isArray(visit.contacts) && visit.contacts.length > 0
          ? visit.contacts.map((c) => ({
              name: c.name || '',
              phone: c.phone || '',
              email: c.email || '',
              role: c.role || '',
            }))
          : [emptyContact()],
      products_interested: Array.isArray(visit.products_interested)
        ? visit.products_interested
        : [],
    });
    setVisitPhotoLocalUri(visit.photo_url || null);
    setCityPickerVisible(false);
    setCitySearchQuery('');
    setFollowupDate('');
    setFollowupNote('');
    setWantEmail(false);
    setEmailTpl(EMAIL_TEMPLATES[0].id);
    const firstEmail = (visit.contacts || []).find((c) => c.email)?.email || '';
    setEmailTo(firstEmail);
    setVisitModalVisible(true);
  };

  // Camera-only photo click inside Visit Form
  const handlePickVisitCameraPhoto = async () => {
    try {
      const asset = await launchCameraOnly(
        'Please enable camera access to click the school visit photo.'
      );
      if (!asset) return;

      setVisitPhotoLocalUri(asset.uri);
      if (visitForm.latitude == null || visitForm.longitude == null) {
        handleCaptureVisitLocation(true, asset);
      }
      setIsUploadingVisitPhoto(true);
      const uploadRes = await api.uploadPhotoToCloudinary(asset);
      setIsUploadingVisitPhoto(false);

      if (uploadRes.success && uploadRes.url) {
        setVisitForm((prev) => ({ ...prev, photo_url: uploadRes.url }));
      } else {
        Alert.alert('Upload Error', uploadRes.error || 'Failed to upload visit photo');
      }
    } catch (err) {
      setIsUploadingVisitPhoto(false);
      Alert.alert('Camera Error', err.message || 'Unable to click photo');
    }
  };

  const updateContactField = (idx, key, val) => {
    setVisitForm((prev) => {
      const nextContacts = prev.contacts.map((c, i) =>
        i === idx ? { ...c, [key]: val } : c
      );
      if (key === 'email' && val && !emailTo) {
        setEmailTo(val);
      }
      return { ...prev, contacts: nextContacts };
    });
  };

  const addContactRow = () => {
    setVisitForm((prev) => ({ ...prev, contacts: [...prev.contacts, emptyContact()] }));
  };

  const removeContactRow = (idx) => {
    setVisitForm((prev) => ({
      ...prev,
      contacts:
        prev.contacts.length > 1
          ? prev.contacts.filter((_, i) => i !== idx)
          : prev.contacts,
    }));
  };

  const toggleProductInterested = (prodId) => {
    setVisitForm((prev) => {
      const exists = prev.products_interested.includes(prodId);
      return {
        ...prev,
        products_interested: exists
          ? prev.products_interested.filter((x) => x !== prodId)
          : [...prev.products_interested, prodId],
      };
    });
  };

  const handleSubmitSchoolVisit = async () => {
    if (!visitForm.school_name.trim()) {
      Alert.alert('School Name Required', 'Please enter the visited school name.');
      return;
    }
    if (!editingVisitId && !visitForm.photo_url && !visitPhotoLocalUri) {
      Alert.alert('Visit Photo Required', 'Please click a camera photo of the visit.');
      return;
    }
    if (!['yes', 'no'].includes(visitForm.got_entry)) {
      Alert.alert('Entry Status Required', 'Please select whether you got entry (Yes/No).');
      return;
    }
    if (visitForm.got_entry === 'yes' && !visitForm.met_with.trim()) {
      Alert.alert('Met With Required', 'Please enter who you met since entry was completed.');
      return;
    }
    if (!['yes', 'no'].includes(visitForm.has_robotics)) {
      Alert.alert('Robotics Status Required', 'Please select whether the school has Robotics (Yes/No).');
      return;
    }
    if (!['yes', 'no'].includes(visitForm.lead_interested)) {
      Alert.alert('Interest Status Required', 'Please select whether the lead is interested (Yes/No).');
      return;
    }
    if (!['yes', 'no'].includes(visitForm.book_samples_given)) {
      Alert.alert('Book Samples Required', 'Please select whether book samples were given (Yes/No).');
      return;
    }
    if (
      visitForm.book_samples_given === 'yes' &&
      (!visitForm.book_samples_qty || parseInt(visitForm.book_samples_qty, 10) < 1)
    ) {
      Alert.alert('Sample Quantity Required', 'Please enter how many book samples were given.');
      return;
    }
    if (isUploadingVisitPhoto) {
      Alert.alert('Please Wait', 'Visit photo is still uploading...');
      return;
    }
    if (wantEmail && !emailTo.trim()) {
      Alert.alert('Recipient Email Required', 'Enter recipient email or turn off Send Email.');
      return;
    }

    const targetReportId = editingReportId || activeReport?.id;
    if (!targetReportId) {
      Alert.alert('No Active Session', 'Please check in first to log a school visit.');
      return;
    }

    const cleanedContacts = (visitForm.contacts || [])
      .filter((c) => c.name?.trim())
      .map((c) => ({
        name: c.name.trim(),
        phone: (c.phone || '').trim() || undefined,
        email: (c.email || '').trim() || undefined,
        role: (c.role || '').trim() || undefined,
      }));

    const visitPayload = {
      school_name: visitForm.school_name.trim(),
      city: (visitForm.city || '').trim() || undefined,
      board: visitForm.board || undefined,
      student_count: visitForm.student_count || undefined,
      fees_range: visitForm.fees_range || undefined,
      has_robotics: visitForm.has_robotics || undefined,
      robotics_provider:
        visitForm.has_robotics === 'yes' ? (visitForm.robotics_provider || '').trim() : null,
      got_entry: visitForm.got_entry || undefined,
      lead_interested: visitForm.lead_interested || undefined,
      followup_mode: visitForm.followup_mode || 'online',
      book_samples_given: visitForm.book_samples_given || undefined,
      book_samples_qty:
        visitForm.book_samples_given === 'yes'
          ? parseInt(visitForm.book_samples_qty, 10)
          : null,
      met_with: (visitForm.met_with || '').trim() || undefined,
      products_interested:
        visitForm.lead_interested === 'yes' ? visitForm.products_interested : [],
      notes: (visitForm.notes || '').trim() || undefined,
      photo_url: visitForm.photo_url || visitPhotoLocalUri || null,
      latitude: visitForm.latitude,
      longitude: visitForm.longitude,
      location_label: (visitForm.location_label || '').trim() || undefined,
      contacts: cleanedContacts,
    };

    setIsSubmittingVisit(true);
    const res = editingVisitId
      ? await api.updateFieldSchoolVisit(targetReportId, editingVisitId, visitPayload)
      : await api.addFieldSchoolVisit(targetReportId, visitPayload);

    if (!res.success || !res.visit) {
      setIsSubmittingVisit(false);
      Alert.alert('Save Failed', res.error || 'Could not save school visit.');
      return;
    }

    let saved = res.visit;

    // Fallback CRM New Lead sync if backend response did not include school_inquiry_id
    if (visitPayload.lead_interested === 'yes' && !saved.school_inquiry_id) {
      try {
        const firstContact = (saved.contacts || cleanedContacts || [])[0] || {};
        const fallbackLeadRes = await api.createSchoolLead({
          school_name: visitPayload.school_name,
          contact_name: firstContact.name || visitPayload.met_with || visitPayload.school_name,
          contact_role: firstContact.role || '',
          phone: firstContact.phone || '',
          email: firstContact.email || '',
          location: visitPayload.city || visitPayload.location_label || '',
          address: visitPayload.location_label || visitPayload.city || '',
          latitude: visitPayload.latitude,
          longitude: visitPayload.longitude,
          board: visitPayload.board || '',
          student_count: visitPayload.student_count || '',
          school_size: visitPayload.student_count || '',
          fee_range: visitPayload.fees_range || '',
          has_robotics: visitPayload.has_robotics || '',
          robotics_provider: visitPayload.robotics_provider || '',
          met_with: visitPayload.met_with || '',
          meeting_type: visitPayload.followup_mode || 'offline',
          school_contacts: cleanedContacts.length > 0
            ? cleanedContacts
            : (visitPayload.met_with ? [{ name: visitPayload.met_with, role: '', phone: '', email: '' }] : []),
          selected_offerings: visitPayload.products_interested || [],
          programs_interested: visitPayload.products_interested || [],
          book_samples_given: visitPayload.book_samples_given || '',
          book_samples_qty: visitPayload.book_samples_qty ?? undefined,
          notes: visitPayload.notes || '',
          status: 'new',
          source: 'field_visit',
          field_report_id: targetReportId,
          field_visit_id: saved.id,
        });
        if (fallbackLeadRes?.success && fallbackLeadRes.lead?.id) {
          saved = { ...saved, school_inquiry_id: fallbackLeadRes.lead.id };
        }
      } catch {
        // Keep visit saved even if fallback CRM sync fails
      }
    }

    // Post-save Action Points matching Web App
    const actionErrors = [];
    if (followupDate.trim() && saved.school_inquiry_id) {
      const fRes = await api.updateSchoolFollowup(
        saved.school_inquiry_id,
        followupDate.trim(),
        followupNote.trim()
      );
      if (!fRes.success) actionErrors.push('Follow-up could not be saved.');
    } else if (followupDate.trim() && !saved.school_inquiry_id) {
      actionErrors.push('Follow-up skipped (mark Lead Interested = YES to link CRM lead first).');
    }

    if (wantEmail && emailTo.trim()) {
      const tpl = EMAIL_TEMPLATES.find((t) => t.id === emailTpl) || EMAIL_TEMPLATES[0];
      const firstContact = (saved.contacts || cleanedContacts || [])[0] || {};
      const subject = tpl.subject
        .replaceAll('{name}', firstContact.name || 'there')
        .replaceAll('{school}', saved.school_name || '');
      const body = tpl.body
        .replaceAll('{name}', firstContact.name || 'there')
        .replaceAll('{school}', saved.school_name || '')
        .replaceAll('{sender}', currentUserName || 'OLL Team');
      const eRes = await api.sendFieldVisitEmail({
        to: emailTo.trim(),
        subject,
        body_html: body.replace(/\n/g, '<br>'),
        body_text: body,
      });
      if (!eRes.success) actionErrors.push(eRes.error || 'Email send failed.');
    }

    // Recompute distance locally AND sync with fresh server report so km updates live
    const patchReportWithVisit = (r) => {
      const visitsList = r.school_visits || [];
      const nextVisits = editingVisitId
        ? visitsList.map((v) => (v.id === editingVisitId ? saved : v))
        : [...visitsList, saved];
      const nextReport = { ...r, school_visits: nextVisits };
      return { ...nextReport, distance_km: getReportDistanceKm(nextReport) };
    };

    setReports((prev) =>
      prev.map((r) => (r.id !== targetReportId ? r : patchReportWithVisit(r)))
    );
    if (activeReport?.id === targetReportId) {
      setActiveReport((prev) => (prev ? patchReportWithVisit(prev) : prev));
    }

    try {
      const freshRes = await api.fetchFieldReportById(targetReportId);
      if (freshRes?.success && freshRes.report) {
        const freshKm = getReportDistanceKm(freshRes.report);
        const synced = { ...freshRes.report, distance_km: freshKm };
        setReports((prev) => prev.map((r) => (r.id === targetReportId ? synced : r)));
        if (activeReport?.id === targetReportId) {
          setActiveReport(synced);
        }
      }
    } catch {
      // Optimistic distance already applied
    }

    setIsSubmittingVisit(false);
    setVisitModalVisible(false);
    resetVisitModalState();

    const summaryNote =
      actionErrors.length > 0 ? `\n\nNote: ${actionErrors.join(' ')}` : '';
    const crmConfirmText = saved?.school_inquiry_id
      ? editingVisitId
        ? `Visit to ${saved.school_name} updated & synced to School CRM.${summaryNote}`
        : `Visit to ${saved.school_name} saved & added as New Lead in School CRM.${summaryNote}`
      : `Visit to ${saved.school_name} saved.${summaryNote}`;
    Alert.alert(
      editingVisitId ? 'Visit Updated' : 'School Visit Saved',
      crmConfirmText
    );
  };

  // Meeting Note submission (matching Web App MeetingModal)
  const handleOpenMeetingModal = (reportId, visit) => {
    setMeetingForm({
      report: visit.meeting?.report || '',
      product_problems: visit.meeting?.product_problems || '',
      next_step: visit.meeting?.next_step || '',
    });
    setMeetingModal({
      visible: true,
      reportId,
      visitId: visit.id,
      schoolName: visit.school_name || 'School Visit',
    });
  };

  const handleSubmitMeeting = async () => {
    if (!meetingForm.report.trim()) {
      Alert.alert('Required', 'Please enter the meeting report notes.');
      return;
    }
    setIsSubmittingMeeting(true);
    const res = await api.addFieldVisitMeeting(meetingModal.reportId, meetingModal.visitId, {
      report: meetingForm.report.trim(),
      product_problems: meetingForm.product_problems.trim() || undefined,
      next_step: meetingForm.next_step.trim() || undefined,
    });
    setIsSubmittingMeeting(false);

    if (res.success && res.meeting) {
      const updateVisits = (list) =>
        (list || []).map((v) =>
          v.id === meetingModal.visitId ? { ...v, meeting: res.meeting } : v
        );
      setReports((prev) =>
        prev.map((r) =>
          r.id === meetingModal.reportId
            ? { ...r, school_visits: updateVisits(r.school_visits) }
            : r
        )
      );
      if (activeReport?.id === meetingModal.reportId) {
        setActiveReport((prev) =>
          prev ? { ...prev, school_visits: updateVisits(prev.school_visits) } : prev
        );
      }
      setMeetingModal({ visible: false, reportId: null, visitId: null, schoolName: '' });
      Alert.alert('Saved', 'Meeting note recorded.');
    } else {
      Alert.alert('Error', res.error || 'Could not save meeting note.');
    }
  };

  const handleSubmitCheckout = async () => {
    if (!activeReport) return;
    setIsSubmittingCheckout(true);

    let lat = null;
    let lon = null;
    try {
      const loc = await captureLocationAndAddress();
      lat = loc.latitude;
      lon = loc.longitude;
    } catch {
      // Optional GPS on checkout
    }

    const res = await api.checkoutFieldReport(activeReport.id, {
      end_notes: checkoutNotes.trim() || 'Field day concluded successfully',
      latitude: lat,
      longitude: lon,
    });
    setIsSubmittingCheckout(false);

    if (res.success && res.report) {
      const totalKm = getReportDistanceKm(res.report);
      const syncedReport = { ...res.report, distance_km: totalKm };
      setActiveReport(null);
      setReports((prev) =>
        prev.map((r) => (r.id === activeReport.id ? syncedReport : r))
      );
      setCheckoutModalVisible(false);
      setCheckoutNotes('');
      Alert.alert(
        'Field Day Completed',
        `Good work, ${currentUserName}! Total distance: ${totalKm.toFixed(2)} km.`
      );
    } else {
      Alert.alert('Checkout Failed', res.error || 'Could not conclude day.');
    }
  };

  const handleDeleteVisit = async (reportId, visitId, schoolName) => {
    Alert.alert(
      'Delete Visit',
      `Are you sure you want to delete the visit for "${schoolName}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await api.deleteFieldSchoolVisit(reportId, visitId);
            if (res.success) {
              const pruneVisit = (r) => {
                const nextVisits = (r.school_visits || []).filter((v) => v.id !== visitId);
                const nextReport = { ...r, school_visits: nextVisits };
                return { ...nextReport, distance_km: getReportDistanceKm(nextReport) };
              };
              setReports((prev) =>
                prev.map((r) => (r.id === reportId ? pruneVisit(r) : r))
              );
              if (activeReport?.id === reportId) {
                setActiveReport((prev) => (prev ? pruneVisit(prev) : prev));
              }
            } else {
              Alert.alert('Error', res.error || 'Failed to delete visit');
            }
          },
        },
      ]
    );
  };

  const handleOpenCrmLead = async (visit) => {
    if (!visit?.school_inquiry_id) return;
    if (typeof onOpenSchoolInCrm === 'function') {
      onOpenSchoolInCrm(visit.school_inquiry_id, visit.school_name);
      return;
    }
    const res = await api.fetchSchoolInquiryById(visit.school_inquiry_id);
    if (res?.success && res.inquiry) {
      const lead = res.inquiry;
      Alert.alert(
        'School CRM New Lead',
        `${lead.school_name}\nStage: ${(lead.status || 'new').toUpperCase()}\nLocation: ${lead.location || '—'}\nContact: ${lead.contact_name || '—'}`
      );
    } else {
      Alert.alert('School CRM', res?.error || 'Could not load linked School CRM lead.');
    }
  };

  const renderVisitCard = (reportId, visit, idx) => (
    <View key={visit.id || idx} style={styles.visitCard}>
      <View style={styles.visitCardTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.visitSchoolName}>{visit.school_name}</Text>
          <Text style={styles.visitCityText}>
            {visit.city ? `${visit.city}` : 'City not set'}
            {visit.at ? ` • ${formatTime(visit.at)}` : ''}
          </Text>
        </View>

        <View style={styles.visitActionsRow}>
          {visit.school_inquiry_id ? (
            <TouchableOpacity
              activeOpacity={0.75}
              style={styles.crmLinkPill}
              onPress={() => handleOpenCrmLead(visit)}
            >
              <Text style={styles.crmLinkPillText}>CRM →</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.iconActionBtn}
            onPress={() => setViewVisitModal({ visible: true, reportId, visit })}
          >
            <Feather name="eye" size={14} color="#2563EB" />
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.iconActionBtn}
            onPress={() => openEditVisitModal(reportId, visit)}
          >
            <Feather name="edit-2" size={14} color="#182858" />
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.iconActionBtn}
            onPress={() => handleDeleteVisit(reportId, visit.id, visit.school_name)}
          >
            <Feather name="trash-2" size={14} color="#DC2626" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Badges matching Web VisitRow */}
      <View style={styles.badgesWrapRow}>
        {visit.board ? <VisitBadgeChip label={visit.board} tone="blue" /> : null}
        {visit.student_count ? (
          <VisitBadgeChip label={`${visit.student_count} students`} tone="amber" />
        ) : null}
        {visit.fees_range ? <VisitBadgeChip label={visit.fees_range} tone="indigo" /> : null}
        {visit.got_entry === 'yes' ? <VisitBadgeChip label="Entry ✓" tone="blue" /> : null}
        {visit.got_entry === 'no' ? <VisitBadgeChip label="No entry" tone="red" /> : null}
        {visit.lead_interested === 'yes' ? (
          <VisitBadgeChip label="Interested" tone="blue" />
        ) : null}
        {visit.lead_interested === 'no' ? (
          <VisitBadgeChip label="Not interested" tone="red" />
        ) : null}
        {visit.has_robotics === 'yes' ? (
          <VisitBadgeChip
            label={`Has robotics${visit.robotics_provider ? ` · ${visit.robotics_provider}` : ''}`}
            tone="amber"
          />
        ) : null}
        {visit.has_robotics === 'no' ? (
          <VisitBadgeChip label="No robotics" tone="slate" />
        ) : null}
        {visit.book_samples_given === 'yes' ? (
          <VisitBadgeChip
            label={`Book samples: ${visit.book_samples_qty || 1}`}
            tone="blue"
          />
        ) : null}
        {visit.book_samples_given === 'no' ? (
          <VisitBadgeChip label="No book samples" tone="slate" />
        ) : null}
        {visit.followup_mode ? (
          <VisitBadgeChip
            label={`Follow-up: ${visit.followup_mode === 'online' ? 'Online' : 'Offline'}`}
            tone={visit.followup_mode === 'online' ? 'blue' : 'amber'}
          />
        ) : null}
      </View>

      {visit.met_with ? (
        <Text style={styles.visitMetaLine}>
          <Text style={styles.visitMetaBold}>Met: </Text>
          {visit.met_with}
        </Text>
      ) : null}

      {Array.isArray(visit.products_interested) && visit.products_interested.length > 0 ? (
        <View style={styles.productsChipList}>
          {visit.products_interested.map((pid) => (
            <VisitBadgeChip key={pid} label={getProductLabel(pid)} tone="indigo" />
          ))}
        </View>
      ) : null}

      {Array.isArray(visit.contacts) &&
        visit.contacts
          .filter((c) => c?.name)
          .map((c, cIdx) => (
            <View key={cIdx} style={styles.visitContactRow}>
              <Feather name="user" size={12} color="#475569" style={{ marginRight: 5 }} />
              <Text style={styles.visitContactText}>
                {c.name}
                {c.role ? ` (${c.role})` : ''}
                {c.phone ? ` • ${c.phone}` : ''}
                {c.email ? ` • ${c.email}` : ''}
              </Text>
            </View>
          ))}

      {visit.notes ? (
        <View style={styles.visitNotesRow}>
          <Text style={styles.visitNotesText}>"{visit.notes}"</Text>
        </View>
      ) : null}

      {visit.photo_url ? (
        <View style={{ marginTop: 10 }}>
          <PhotoCardWithUserAttached
            photoUrl={visit.photo_url}
            userName={currentUserName}
            userEmail={currentUserEmail}
            timestamp={visit.at}
            locationLabel={visit.location_label || visit.school_name}
            tagLabel="School Visit Photo"
            onPressImage={() =>
              setPreviewImageModal({
                visible: true,
                url: visit.photo_url,
                title: `Visit: ${visit.school_name}`,
              })
            }
          />
        </View>
      ) : null}

      {/* Meeting Note summary or Add Meeting button */}
      {visit.meeting ? (
        <View style={styles.meetingBox}>
          <Text style={styles.meetingTitle}>Meeting Report</Text>
          <Text style={styles.meetingBody}>{visit.meeting.report}</Text>
          {visit.meeting.product_problems ? (
            <Text style={styles.meetingIssues}>
              Issues: {visit.meeting.product_problems}
            </Text>
          ) : null}
          {visit.meeting.next_step ? (
            <Text style={styles.meetingNext}>Next: {visit.meeting.next_step}</Text>
          ) : null}
          <TouchableOpacity
            activeOpacity={0.75}
            style={styles.meetingEditLink}
            onPress={() => handleOpenMeetingModal(reportId, visit)}
          >
            <Feather name="edit-3" size={12} color="#2563EB" style={{ marginRight: 4 }} />
            <Text style={styles.meetingBtnText}>Edit Meeting Note</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity
          activeOpacity={0.8}
          style={styles.meetingAddBtn}
          onPress={() => handleOpenMeetingModal(reportId, visit)}
        >
          <Feather name="file-text" size={13} color="#182858" style={{ marginRight: 6 }} />
          <Text style={styles.meetingAddBtnText}>Add Meeting Note</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.topHeader}>
        <View style={styles.headerLeftRow}>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.backButton}
            onPress={onBackToChat}
            accessibilityLabel="Back to AI Chat"
          >
            <Ionicons name="arrow-back" size={20} color="#0F172A" />
          </TouchableOpacity>
          <View style={styles.headerPinCircle}>
            <Ionicons name="location" size={17} color="#2563EB" />
          </View>
          <View style={{ marginLeft: 8 }}>
            <Text style={styles.headerTitle}>Field Reports</Text>
            <Text style={styles.headerSubtitle}>{currentUserName}</Text>
          </View>
        </View>

        <View style={styles.headerRightRow}>
          <TouchableOpacity
            activeOpacity={0.8}
            style={styles.refreshHeaderBtn}
            onPress={onRefresh}
            accessibilityLabel="Refresh Field Reports"
          >
            <Feather name="rotate-cw" size={16} color="#182858" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Sub-Tabs Nav matching Web-Admin: My Field Day | Reports | Calendar */}
      <View style={styles.subTabsContainer}>
        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.subTabPill, subTab === 'field_day' && styles.subTabPillActive]}
          onPress={() => setSubTab('field_day')}
        >
          <Ionicons
            name="walk-outline"
            size={14}
            color={subTab === 'field_day' ? '#2563EB' : '#64748B'}
            style={{ marginRight: 5 }}
          />
          <Text
            style={[
              styles.subTabLabel,
              subTab === 'field_day' && styles.subTabLabelActive,
            ]}
          >
            My Field Day
          </Text>
          {activeReport ? <View style={styles.activeDot} /> : null}
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.subTabPill, subTab === 'reports' && styles.subTabPillActive]}
          onPress={() => setSubTab('reports')}
        >
          <Ionicons
            name="document-text-outline"
            size={14}
            color={subTab === 'reports' ? '#2563EB' : '#64748B'}
            style={{ marginRight: 5 }}
          />
          <Text
            style={[
              styles.subTabLabel,
              subTab === 'reports' && styles.subTabLabelActive,
            ]}
          >
            Reports
          </Text>
          {reports.length > 0 ? (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{reports.length}</Text>
            </View>
          ) : null}
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.subTabPill, subTab === 'calendar' && styles.subTabPillActive]}
          onPress={() => setSubTab('calendar')}
        >
          <Ionicons
            name="calendar-outline"
            size={14}
            color={subTab === 'calendar' ? '#2563EB' : '#64748B'}
            style={{ marginRight: 5 }}
          />
          <Text
            style={[
              styles.subTabLabel,
              subTab === 'calendar' && styles.subTabLabelActive,
            ]}
          >
            Calendar
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main Content */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading your field visits...</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={['#2563EB']}
              tintColor="#2563EB"
            />
          }
        >
          {/* TAB 1: MY FIELD DAY */}
          {subTab === 'field_day' && (
            <View style={styles.tabContentWrapper}>
              {!activeReport ? (
                <View style={styles.readyCard}>
                  <View style={styles.readyPinCircle}>
                    <Ionicons name="location-outline" size={46} color="#CBD5E1" />
                  </View>

                  <Text style={styles.readyTitle}>Ready to hit the field?</Text>
                  <Text style={styles.readySubtitle}>
                    Click a camera photo to check in and start logging your school visits.
                  </Text>

                  <View style={styles.readyUserTag}>
                    <View style={styles.readyUserAvatar}>
                      <Text style={styles.readyUserAvatarText}>
                        {getInitials(currentUserName)}
                      </Text>
                    </View>
                    <View>
                      <Text style={styles.readyUserNameText}>{currentUserName}</Text>
                      {currentUserEmail ? (
                        <Text style={styles.readyUserEmailText}>{currentUserEmail}</Text>
                      ) : null}
                    </View>
                  </View>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    style={styles.checkInMainBtn}
                    onPress={() => handlePickCheckinCameraPhoto(true)}
                  >
                    <Feather name="camera" size={17} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.checkInMainBtnText}>Check In (click photo)</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.activeDayContainer}>
                  <View style={styles.activeDayBanner}>
                    <View style={styles.activeBannerTopRow}>
                      <View style={styles.liveIndicatorRow}>
                        <View style={styles.pulsingBlueDot} />
                        <Text style={styles.liveBannerTitle}>Active Field Day</Text>
                      </View>
                      <View style={styles.activeTagPill}>
                        <Text style={styles.activeTagPillText}>IN PROGRESS</Text>
                      </View>
                    </View>

                    <View style={styles.activeMetricsRow}>
                      <View style={styles.metricItem}>
                        <Text style={styles.metricValue}>
                          {activeReport.school_visits?.length || 0}
                        </Text>
                        <Text style={styles.metricLabel}>Schools Visited</Text>
                      </View>
                      <View style={styles.metricDivider} />
                      <View style={styles.metricItem}>
                        <Text style={styles.metricValue}>
                          {`${getReportDistanceKm(activeReport).toFixed(2)} km`}
                        </Text>
                        <Text style={styles.metricLabel}>Distance</Text>
                      </View>
                      <View style={styles.metricDivider} />
                      <View style={styles.metricItem}>
                        <Text style={styles.metricValue}>
                          {formatTime(activeReport.check_in?.at)}
                        </Text>
                        <Text style={styles.metricLabel}>Checked In</Text>
                      </View>
                    </View>
                  </View>

                  {activeReport.check_in?.photo_url ? (
                    <View style={{ marginVertical: 14 }}>
                      <Text style={styles.sectionHeading}>Check-In Photo</Text>
                      <PhotoCardWithUserAttached
                        photoUrl={activeReport.check_in.photo_url}
                        userName={activeReport.user_name || currentUserName}
                        userEmail={activeReport.user_email || currentUserEmail}
                        timestamp={activeReport.check_in.at}
                        locationLabel={activeReport.check_in.location_label}
                        notes={activeReport.check_in.notes}
                        tagLabel="Field Day Check-In"
                        onPressImage={() =>
                          setPreviewImageModal({
                            visible: true,
                            url: activeReport.check_in.photo_url,
                            title: `Check-In by ${activeReport.user_name || currentUserName}`,
                          })
                        }
                      />
                    </View>
                  ) : null}

                  <View style={styles.activeActionsRow}>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      style={styles.addVisitBtn}
                      onPress={() => openNewVisitModal(true)}
                    >
                      <Feather name="camera" size={15} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.addVisitBtnText}>Click Photo & Add Visit</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.85}
                      style={styles.checkoutBtn}
                      onPress={() => setCheckoutModalVisible(true)}
                    >
                      <Feather name="log-out" size={15} color="#DC2626" style={{ marginRight: 5 }} />
                      <Text style={styles.checkoutBtnText}>Check Out</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.visitsSection}>
                    <View style={styles.visitsSectionHeader}>
                      <Text style={styles.sectionHeading}>
                        Today's Visits ({activeReport.school_visits?.length || 0})
                      </Text>
                    </View>

                    {!activeReport.school_visits || activeReport.school_visits.length === 0 ? (
                      <View style={styles.emptyVisitsBox}>
                        <Ionicons name="school-outline" size={32} color="#94A3B8" />
                        <Text style={styles.emptyVisitsTitle}>No School Visits Logged Yet</Text>
                        <Text style={styles.emptyVisitsSub}>
                          Tap "Click Photo & Add Visit" above to capture a photo and fill out the school visit form.
                        </Text>
                      </View>
                    ) : (
                      activeReport.school_visits.map((visit, idx) =>
                        renderVisitCard(activeReport.id, visit, idx)
                      )
                    )}
                  </View>
                </View>
              )}
            </View>
          )}

          {/* TAB 2 & TAB 3: REPORTS & CALENDAR (matching Web-Admin) */}
          {(subTab === 'reports' || subTab === 'calendar') && (
            <View style={styles.tabContentWrapper}>
              {/* Month & Team Member Filters */}
              <View style={styles.filtersBarCard}>
                <View style={styles.monthFilterRow}>
                  <Text style={styles.filterMiniLabel}>MONTH</Text>
                  <View style={styles.monthStepper}>
                    <TouchableOpacity
                      style={styles.monthStepBtn}
                      onPress={() => {
                        setMonthFilter((m) => shiftMonthIso(m, -1));
                        setSelectedCalDay(null);
                      }}
                    >
                      <Feather name="chevron-left" size={16} color="#182858" />
                    </TouchableOpacity>
                    <Text style={styles.monthStepValue}>
                      {formatMonthDisplay(monthFilter)}
                    </Text>
                    <TouchableOpacity
                      style={styles.monthStepBtn}
                      onPress={() => {
                        setMonthFilter((m) => shiftMonthIso(m, 1));
                        setSelectedCalDay(null);
                      }}
                    >
                      <Feather name="chevron-right" size={16} color="#182858" />
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity style={styles.refreshBtn} onPress={loadReports}>
                    <Feather name="refresh-cw" size={12} color="#2563EB" />
                  </TouchableOpacity>
                </View>

                {teamUsers.length > 1 && (
                  <View style={{ marginTop: 10 }}>
                    <Text style={styles.filterMiniLabel}>TEAM MEMBER</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      style={{ marginTop: 4 }}
                    >
                      <TouchableOpacity
                        style={[
                          styles.memberFilterPill,
                          userFilter === 'all' && styles.memberFilterPillActive,
                        ]}
                        onPress={() => setUserFilter('all')}
                      >
                        <Text
                          style={[
                            styles.memberFilterText,
                            userFilter === 'all' && styles.memberFilterTextActive,
                          ]}
                        >
                          All ({teamUsers.length})
                        </Text>
                      </TouchableOpacity>
                      {teamUsers.map((u) => {
                        const active = userFilter === u.id;
                        return (
                          <TouchableOpacity
                            key={u.id}
                            style={[
                              styles.memberFilterPill,
                              active && styles.memberFilterPillActive,
                            ]}
                            onPress={() => setUserFilter(u.id)}
                          >
                            <Text
                              style={[
                                styles.memberFilterText,
                                active && styles.memberFilterTextActive,
                              ]}
                            >
                              {u.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}
              </View>

              {/* 5 KPI Cards matching Web-Admin */}
              <View style={styles.kpiStripGrid}>
                {[
                  { label: 'Days on Field', val: kpis.days, bg: '#182858' },
                  { label: 'Schools Visited', val: kpis.visits, bg: '#2563EB' },
                  { label: 'Entries Gained', val: kpis.entries, bg: '#4338CA' },
                  { label: 'Interested', val: kpis.interested, bg: '#D97706' },
                  { label: 'Distance (km)', val: kpis.km, bg: '#C82020' },
                ].map((c) => (
                  <View key={c.label} style={[styles.kpiMiniCard, { backgroundColor: c.bg }]}>
                    <Text style={styles.kpiMiniLabel}>{c.label}</Text>
                    <Text style={styles.kpiMiniVal}>{c.val}</Text>
                  </View>
                ))}
              </View>

              {subTab === 'calendar' ? (
                <View style={styles.calendarCard}>
                  <View style={styles.calWeekRow}>
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => (
                      <Text key={w} style={styles.calWeekHeader}>
                        {w}
                      </Text>
                    ))}
                  </View>
                  <View style={styles.calGrid}>
                    {calendarCells.map((c) =>
                      c.empty ? (
                        <View key={c.key} style={styles.calCellEmpty} />
                      ) : (
                        <TouchableOpacity
                          key={c.key}
                          activeOpacity={0.75}
                          style={[
                            styles.calCell,
                            c.dayReports.length > 0 && styles.calCellHasVisits,
                            selectedCalDay === c.dk && styles.calCellSelected,
                          ]}
                          onPress={() =>
                            setSelectedCalDay((prev) => (prev === c.dk ? null : c.dk))
                          }
                        >
                          <Text style={styles.calCellDayNum}>{c.d}</Text>
                          {c.dayReports.length > 0 && (
                            <View style={styles.calCellFooter}>
                              <Text style={styles.calVisitsCount} numberOfLines={1}>
                                {c.visits}v
                              </Text>
                              <View style={styles.calDotsRow}>
                                {c.userInitials.map((ini, idx) => (
                                  <View key={idx} style={styles.calUserDot}>
                                    <Text style={styles.calUserDotText}>{ini}</Text>
                                  </View>
                                ))}
                              </View>
                            </View>
                          )}
                        </TouchableOpacity>
                      )
                    )}
                  </View>

                  {selectedCalDay && (
                    <View style={styles.selectedDayPanel}>
                      <Text style={styles.agendaHeading}>
                        {formatDayHeading(selectedCalDay)}
                      </Text>
                      {filteredReports
                        .filter((r) => dayKey(r.check_in?.at || r.created_at) === selectedCalDay)
                        .map((r) => (
                          <View key={r.id} style={styles.dayReportBlock}>
                            <View style={styles.dayReportUserRow}>
                              <Feather name="user" size={13} color="#182858" style={{ marginRight: 5 }} />
                              <Text style={styles.reportUserName}>{r.user_name || currentUserName}</Text>
                              <Text style={styles.reportDateText}>
                                {' '}
                                • since {formatTime(r.check_in?.at)}
                              </Text>
                            </View>
                            {(r.school_visits || []).length === 0 ? (
                              <Text style={styles.emptyVisitsSub}>No visits logged in this session.</Text>
                            ) : (
                              r.school_visits.map((v, vIdx) => renderVisitCard(r.id, v, vIdx))
                            )}
                          </View>
                        ))}
                    </View>
                  )}
                </View>
              ) : filteredReports.length === 0 ? (
                <View style={styles.emptyVisitsBox}>
                  <Ionicons name="folder-open-outline" size={38} color="#94A3B8" />
                  <Text style={styles.emptyVisitsTitle}>No Visits in This Window</Text>
                  <Text style={styles.emptyVisitsSub}>
                    No field reports found for {formatMonthDisplay(monthFilter)}.
                  </Text>
                </View>
              ) : userFilter === 'all' && groupedByUser.length > 1 ? (
                <View>
                  {groupedByUser.map((u) => (
                    <View key={u.uid} style={styles.userGroupBlock}>
                      <View style={styles.userGroupHeader}>
                        <View style={styles.userGroupAvatar}>
                          <Text style={styles.userGroupAvatarText}>
                            {getInitials(u.name)}
                          </Text>
                        </View>
                        <View style={{ flex: 1, marginLeft: 10 }}>
                          <Text style={styles.userGroupName}>{u.name}</Text>
                          <Text style={styles.userGroupSub}>
                            {u.kpis.days} day{u.kpis.days === 1 ? '' : 's'} • {u.reports.length} check-in
                            {u.reports.length === 1 ? '' : 's'}
                          </Text>
                        </View>
                        <View style={styles.userGroupBadge}>
                          <Text style={styles.userGroupBadgeText}>{u.kpis.visits} visits</Text>
                        </View>
                      </View>

                      <View style={{ padding: 10 }}>
                        {u.days.map(([day, rows]) => {
                          const expandKey = `${u.uid}-${day}`;
                          const isOpen = !!expandedDays[expandKey];
                          const dayVisits = rows.reduce(
                            (n, r) => n + (r.school_visits?.length || 0),
                            0
                          );
                          const dayKm = rows.reduce(
                            (n, r) => n + getReportDistanceKm(r),
                            0
                          );
                          return (
                            <View key={expandKey} style={styles.dayGroupCard}>
                              <TouchableOpacity
                                style={styles.dayGroupHeader}
                                onPress={() =>
                                  setExpandedDays((prev) => ({
                                    ...prev,
                                    [expandKey]: !prev[expandKey],
                                  }))
                                }
                              >
                                <Feather
                                  name={isOpen ? 'chevron-down' : 'chevron-right'}
                                  size={16}
                                  color="#64748B"
                                  style={{ marginRight: 6 }}
                                />
                                <View style={{ flex: 1 }}>
                                  <Text style={styles.dayGroupDate}>
                                    {formatDayHeading(day)}
                                  </Text>
                                  <Text style={styles.dayGroupMeta}>
                                    {dayVisits} visits • {dayKm.toFixed(1)} km
                                  </Text>
                                </View>
                              </TouchableOpacity>
                              {isOpen && (
                                <View style={styles.dayGroupBody}>
                                  {rows.map((r) => (
                                    <View key={r.id} style={styles.dayReportBlock}>
                                      <View style={styles.dayReportUserRow}>
                                        <Text style={styles.reportDateText}>
                                          Since {formatTime(r.check_in?.at)} •{' '}
                                          {r.check_out ? 'Closed' : 'Live'}
                                        </Text>
                                        {canDeleteReport(r) && (
                                          <TouchableOpacity
                                            onPress={() => handleDeleteCheckin(r)}
                                            style={{ marginLeft: 'auto' }}
                                          >
                                            <Text style={styles.deleteCheckinText}>
                                              Delete check-in
                                            </Text>
                                          </TouchableOpacity>
                                        )}
                                      </View>
                                      {r.check_in?.photo_url ? (
                                        <TouchableOpacity
                                          onPress={() =>
                                            setPreviewImageModal({
                                              visible: true,
                                              url: r.check_in.photo_url,
                                              title: `Check-In • ${r.user_name || u.name}`,
                                            })
                                          }
                                        >
                                          <Image
                                            source={{ uri: r.check_in.photo_url }}
                                            style={styles.smallCheckinThumb}
                                          />
                                        </TouchableOpacity>
                                      ) : null}
                                      {(r.school_visits || []).length === 0 ? (
                                        <Text style={styles.emptyVisitsSub}>
                                          No visits logged in this session.
                                        </Text>
                                      ) : (
                                        r.school_visits.map((v, vIdx) =>
                                          renderVisitCard(r.id, v, vIdx)
                                        )
                                      )}
                                    </View>
                                  ))}
                                </View>
                              )}
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <View>
                  {groupedByDay.map(([day, rows]) => {
                    const isOpen = !!expandedDays[day];
                    const dayVisits = rows.reduce(
                      (n, r) => n + (r.school_visits?.length || 0),
                      0
                    );
                    const dayKm = rows.reduce((n, r) => n + getReportDistanceKm(r), 0);
                    return (
                      <View key={day} style={styles.dayGroupCard}>
                        <TouchableOpacity
                          style={styles.dayGroupHeader}
                          onPress={() =>
                            setExpandedDays((prev) => ({ ...prev, [day]: !prev[day] }))
                          }
                        >
                          <Feather
                            name={isOpen ? 'chevron-down' : 'chevron-right'}
                            size={16}
                            color="#64748B"
                            style={{ marginRight: 6 }}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.dayGroupDate}>{formatDayHeading(day)}</Text>
                            <Text style={styles.dayGroupMeta}>
                              {dayVisits} visits • {dayKm.toFixed(1)} km
                            </Text>
                          </View>
                        </TouchableOpacity>
                        {isOpen && (
                          <View style={styles.dayGroupBody}>
                            {rows.map((r) => (
                              <View key={r.id} style={styles.dayReportBlock}>
                                <View style={styles.dayReportUserRow}>
                                  <Text style={styles.reportUserName}>
                                    {r.user_name || currentUserName}
                                  </Text>
                                  <Text style={styles.reportDateText}>
                                    {' '}
                                    • since {formatTime(r.check_in?.at)}
                                  </Text>
                                  {canDeleteReport(r) && (
                                    <TouchableOpacity
                                      onPress={() => handleDeleteCheckin(r)}
                                      style={{ marginLeft: 'auto' }}
                                    >
                                      <Text style={styles.deleteCheckinText}>Delete check-in</Text>
                                    </TouchableOpacity>
                                  )}
                                </View>
                                {r.check_in?.photo_url ? (
                                  <TouchableOpacity
                                    onPress={() =>
                                      setPreviewImageModal({
                                        visible: true,
                                        url: r.check_in.photo_url,
                                        title: `Check-In • ${r.user_name || currentUserName}`,
                                      })
                                    }
                                  >
                                    <Image
                                      source={{ uri: r.check_in.photo_url }}
                                      style={styles.smallCheckinThumb}
                                    />
                                  </TouchableOpacity>
                                ) : null}
                                {(r.school_visits || []).length === 0 ? (
                                  <Text style={styles.emptyVisitsSub}>
                                    No visits logged in this session.
                                  </Text>
                                ) : (
                                  r.school_visits.map((v, vIdx) =>
                                    renderVisitCard(r.id, v, vIdx)
                                  )
                                )}
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* MODAL 1: Check-In Modal (Camera ONLY — no gallery) */}
      <Modal
        visible={checkinModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setCheckinModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContentCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={styles.modalIconWrap}>
                  <Feather name="camera" size={16} color="#2563EB" />
                </View>
                <View style={{ marginLeft: 8 }}>
                  <Text style={styles.modalTitle}>Field Day Check-In</Text>
                  <Text style={styles.modalSubtitle}>Live camera photo required</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setCheckinModalVisible(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 480 }} showsVerticalScrollIndicator={false}>
              <View style={styles.modalUserIdentityStrip}>
                <View style={styles.attachedAvatar}>
                  <Text style={styles.attachedAvatarText}>
                    {getInitials(currentUserName)}
                  </Text>
                </View>
                <View style={{ marginLeft: 9, flex: 1 }}>
                  <Text style={styles.modalUserName}>{currentUserName}</Text>
                  {currentUserEmail ? (
                    <Text style={styles.modalUserRole}>{currentUserEmail}</Text>
                  ) : null}
                </View>
              </View>

              {selectedImageUri || uploadedCloudinaryUrl ? (
                <View style={{ marginVertical: 10 }}>
                  <PhotoCardWithUserAttached
                    photoUrl={uploadedCloudinaryUrl || selectedImageUri}
                    userName={currentUserName}
                    userEmail={currentUserEmail}
                    timestamp={new Date().toISOString()}
                    locationLabel={locationLabel}
                    tagLabel="Live Check-In Photo"
                  />
                  {isUploadingPhoto && (
                    <View style={styles.uploadingOverlay}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <Text style={styles.uploadingText}>Uploading photo...</Text>
                    </View>
                  )}
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={styles.retakeBtn}
                    onPress={() => handlePickCheckinCameraPhoto(false)}
                  >
                    <Feather name="camera" size={13} color="#2563EB" style={{ marginRight: 5 }} />
                    <Text style={styles.retakeBtnText}>Retake Photo (Camera)</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.photoPickerBox}>
                  <Ionicons name="camera-outline" size={42} color="#2563EB" />
                  <Text style={styles.pickerBoxTitle}>Take Photo to Check In</Text>
                  <Text style={styles.pickerBoxSub}>
                    Click a live photo using your camera to start your field day.
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    style={[styles.cameraBtn, { width: '100%' }]}
                    onPress={() => handlePickCheckinCameraPhoto(false)}
                  >
                    <Feather name="camera" size={14} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.cameraBtnText}>Open Camera</Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.webSectionBox}>
                <View style={styles.webSectionHeaderRow}>
                  <Text style={styles.webSectionLabel}>CHECK-IN LOCATION</Text>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    style={styles.smallOutlineBtn}
                    onPress={() => handleDetectCheckinLocation(null, false)}
                    disabled={isDetectingCheckinLoc}
                  >
                    {isDetectingCheckinLoc ? (
                      <ActivityIndicator size="small" color="#2563EB" />
                    ) : (
                      <>
                        <Feather name="navigation" size={12} color="#2563EB" style={{ marginRight: 4 }} />
                        <Text style={styles.smallOutlineBtnText}>
                          {checkinCoords.latitude != null ? 'Re-Detect Location' : 'Auto-Detect Location'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
                {checkinCoords.latitude != null && checkinCoords.longitude != null ? (
                  <View style={styles.coordsStrip}>
                    <Text style={styles.coordsText}>
                      {checkinCoords.latitude.toFixed(5)}, {checkinCoords.longitude.toFixed(5)}
                    </Text>
                    <Text style={styles.coordsBadgeText}>GPS Captured</Text>
                  </View>
                ) : (
                  <Text style={styles.webSectionHint}>
                    Tap "Auto-Detect Location" or fill your City / Area below.
                  </Text>
                )}
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Location Label (Auto-filled, editable)</Text>
                <TextInput
                  style={styles.formInput}
                  value={locationLabel}
                  onChangeText={setLocationLabel}
                  placeholder="City / Area"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Check-in Notes (Optional)</Text>
                <TextInput
                  style={[styles.formInput, { minHeight: 60 }]}
                  value={checkinNotes}
                  onChangeText={setCheckinNotes}
                  placeholder="Notes for today's field visit..."
                  placeholderTextColor="#94A3B8"
                  multiline
                />
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setCheckinModalVisible(false)}
                disabled={isSubmittingCheckin}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalSubmitBtn,
                  (!selectedImageUri && !uploadedCloudinaryUrl) && styles.modalSubmitBtnDisabled,
                ]}
                onPress={handleSubmitCheckin}
                disabled={isSubmittingCheckin || (!selectedImageUri && !uploadedCloudinaryUrl)}
              >
                {isSubmittingCheckin ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons
                      name="checkmark-circle"
                      size={16}
                      color="#FFFFFF"
                      style={{ marginRight: 5 }}
                    />
                    <Text style={styles.modalSubmitText}>Confirm & Start Day</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 2: Add / Edit School Visit Form (Matches Web AdminFieldReports.jsx) */}
      <Modal
        visible={visitModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => {
          setVisitModalVisible(false);
          resetVisitModalState();
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContentCard, { maxHeight: '92%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={styles.modalIconWrap}>
                  <Ionicons name="school" size={16} color="#2563EB" />
                </View>
                <View style={{ marginLeft: 8 }}>
                  <Text style={styles.modalTitle}>
                    {editingVisitId ? 'Edit School Visit' : 'Log School Visit'}
                  </Text>
                  <Text style={styles.modalSubtitle}>Click camera photo & fill visit details</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setVisitModalVisible(false);
                  resetVisitModalState();
                }}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ paddingVertical: 8 }} showsVerticalScrollIndicator={false}>
              {/* 1. Visit Photo * (Camera only — matching Web SchoolVisitModal) */}
              <View style={styles.webSectionBox}>
                <View style={styles.webSectionHeaderRow}>
                  <Text style={styles.webSectionLabel}>VISIT PHOTO *</Text>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    style={styles.smallCameraBtn}
                    onPress={handlePickVisitCameraPhoto}
                  >
                    <Feather name="camera" size={13} color="#FFFFFF" style={{ marginRight: 5 }} />
                    <Text style={styles.smallCameraBtnText}>
                      {visitForm.photo_url || visitPhotoLocalUri ? 'Retake' : 'Click Photo'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {visitForm.photo_url || visitPhotoLocalUri ? (
                  <View style={{ marginTop: 8 }}>
                    <Image
                      source={{ uri: visitForm.photo_url || visitPhotoLocalUri }}
                      style={styles.visitFormPhotoThumb}
                      resizeMode="cover"
                    />
                    {isUploadingVisitPhoto && (
                      <View style={styles.uploadingOverlay}>
                        <ActivityIndicator size="small" color="#FFFFFF" />
                        <Text style={styles.uploadingText}>Uploading photo...</Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <Text style={styles.webSectionHint}>
                    Photo required — tap "Click Photo" to open the camera.
                  </Text>
                )}
              </View>

              {/* 2. School Location (Auto-Detected) */}
              <View style={styles.webSectionBox}>
                <View style={styles.webSectionHeaderRow}>
                  <Text style={styles.webSectionLabel}>SCHOOL LOCATION (AUTO-DETECT)</Text>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    style={styles.smallOutlineBtn}
                    onPress={() => handleCaptureVisitLocation(false)}
                    disabled={isCapturingLocation}
                  >
                    {isCapturingLocation ? (
                      <ActivityIndicator size="small" color="#2563EB" />
                    ) : (
                      <>
                        <Feather name="navigation" size={12} color="#2563EB" style={{ marginRight: 4 }} />
                        <Text style={styles.smallOutlineBtnText}>
                          {visitForm.latitude != null ? 'Refresh Location' : 'Auto-Detect Location'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
                {visitForm.latitude != null && visitForm.longitude != null ? (
                  <View style={styles.coordsStrip}>
                    <Text style={styles.coordsText}>
                      {visitForm.latitude.toFixed(5)}, {visitForm.longitude.toFixed(5)}
                    </Text>
                    <TouchableOpacity
                      onPress={() =>
                        Linking.openURL(
                          `https://www.google.com/maps/search/?api=1&query=${visitForm.latitude},${visitForm.longitude}`
                        ).catch(() => {})
                      }
                    >
                      <Text style={styles.openMapsLink}>Open in Maps</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Text style={styles.webSectionHint}>
                    Tap "Auto-Detect Location" to detect City & GPS coordinates.
                  </Text>
                )}
              </View>

              {/* 3. School Name * + Got Entry * */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>School Name *</Text>
                <TextInput
                  style={styles.formInput}
                  value={visitForm.school_name}
                  onChangeText={(v) => setVisitForm((f) => ({ ...f, school_name: v }))}
                  placeholder="Enter visited school name"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Did you get entry? *</Text>
                <YesNoToggle
                  value={visitForm.got_entry}
                  onChange={(v) => setVisitForm((f) => ({ ...f, got_entry: v }))}
                />
              </View>

              {/* 4. City Dropdown (Auto-filled, searchable / custom) + Location Area */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>City (Auto-filled, selectable)</Text>
                <View style={styles.cityDropdownRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    style={[styles.formInput, styles.cityDropdownTrigger]}
                    onPress={() => {
                      setCitySearchQuery('');
                      setCityPickerVisible(true);
                    }}
                  >
                    <Feather name="map-pin" size={14} color="#64748B" style={{ marginRight: 8 }} />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 13,
                        color: visitForm.city ? '#0F172A' : '#94A3B8',
                        fontWeight: visitForm.city ? '600' : '400',
                      }}
                      numberOfLines={1}
                    >
                      {visitForm.city || 'Select or search city...'}
                    </Text>
                    {visitForm.city ? (
                      <TouchableOpacity
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        onPress={() => setVisitForm((f) => ({ ...f, city: '' }))}
                        style={{ marginRight: 6 }}
                      >
                        <Feather name="x" size={14} color="#64748B" />
                      </TouchableOpacity>
                    ) : null}
                    <Feather name="chevron-down" size={16} color="#64748B" />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Location / Area (Auto-filled, editable)</Text>
                <TextInput
                  style={styles.formInput}
                  value={visitForm.location_label}
                  onChangeText={(v) => setVisitForm((f) => ({ ...f, location_label: v }))}
                  placeholder="Auto-filled from location or enter locality"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              {/* 5. Board */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Board</Text>
                <View style={styles.chipsWrap}>
                  {BOARDS.map((b) => {
                    const active = visitForm.board === b;
                    return (
                      <TouchableOpacity
                        key={b}
                        activeOpacity={0.8}
                        style={[styles.selectChip, active && styles.selectChipActive]}
                        onPress={() =>
                          setVisitForm((f) => ({ ...f, board: active ? '' : b }))
                        }
                      >
                        <Text
                          style={[
                            styles.selectChipText,
                            active && styles.selectChipTextActive,
                          ]}
                        >
                          {b}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* 6. Students Bucket */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Students</Text>
                <View style={styles.chipsWrap}>
                  {STUDENT_BUCKETS.map((s) => {
                    const active = visitForm.student_count === s;
                    return (
                      <TouchableOpacity
                        key={s}
                        activeOpacity={0.8}
                        style={[styles.selectChip, active && styles.selectChipActive]}
                        onPress={() =>
                          setVisitForm((f) => ({ ...f, student_count: active ? '' : s }))
                        }
                      >
                        <Text
                          style={[
                            styles.selectChipText,
                            active && styles.selectChipTextActive,
                          ]}
                        >
                          {s}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* 7. Fees Range */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Fees Range</Text>
                <View style={styles.chipsWrap}>
                  {FEES_BUCKETS.map((fr) => {
                    const active = visitForm.fees_range === fr;
                    return (
                      <TouchableOpacity
                        key={fr}
                        activeOpacity={0.8}
                        style={[styles.selectChip, active && styles.selectChipActive]}
                        onPress={() =>
                          setVisitForm((f) => ({ ...f, fees_range: active ? '' : fr }))
                        }
                      >
                        <Text
                          style={[
                            styles.selectChipText,
                            active && styles.selectChipTextActive,
                          ]}
                        >
                          {fr}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* 8. Who did you meet? */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>
                  Who did you meet? {visitForm.got_entry === 'yes' ? '*' : ''}
                </Text>
                <TextInput
                  style={styles.formInput}
                  value={visitForm.met_with}
                  onChangeText={(v) => setVisitForm((f) => ({ ...f, met_with: v }))}
                  placeholder="e.g. Mrs. Sharma (Principal)"
                  placeholderTextColor="#94A3B8"
                />
              </View>

              {/* 9. Contacts (multiple contacts matching Web App) */}
              <View style={styles.formGroup}>
                <View style={styles.webSectionHeaderRow}>
                  <Text style={styles.webSectionLabel}>CONTACTS</Text>
                  <TouchableOpacity onPress={addContactRow} style={styles.addContactLink}>
                    <Feather name="plus" size={13} color="#2563EB" style={{ marginRight: 3 }} />
                    <Text style={styles.addContactLinkText}>Add contact</Text>
                  </TouchableOpacity>
                </View>

                {visitForm.contacts.map((c, idx) => (
                  <View key={idx} style={styles.contactCardBox}>
                    <View style={styles.contactCardHeader}>
                      <Text style={styles.contactCardTitle}>Contact #{idx + 1}</Text>
                      {visitForm.contacts.length > 1 && (
                        <TouchableOpacity onPress={() => removeContactRow(idx)}>
                          <Feather name="trash-2" size={14} color="#DC2626" />
                        </TouchableOpacity>
                      )}
                    </View>
                    <View style={styles.formRow}>
                      <TextInput
                        style={[styles.formInput, { flex: 1, marginRight: 6, marginBottom: 6 }]}
                        value={c.name}
                        onChangeText={(v) => updateContactField(idx, 'name', v)}
                        placeholder="Name"
                        placeholderTextColor="#94A3B8"
                      />
                      <TextInput
                        style={[styles.formInput, { flex: 1, marginBottom: 6 }]}
                        value={c.phone}
                        onChangeText={(v) => updateContactField(idx, 'phone', v)}
                        placeholder="Phone"
                        placeholderTextColor="#94A3B8"
                        keyboardType="phone-pad"
                      />
                    </View>
                    <View style={styles.formRow}>
                      <TextInput
                        style={[styles.formInput, { flex: 1.2, marginRight: 6 }]}
                        value={c.email}
                        onChangeText={(v) => updateContactField(idx, 'email', v)}
                        placeholder="Email"
                        placeholderTextColor="#94A3B8"
                        keyboardType="email-address"
                        autoCapitalize="none"
                      />
                      <TouchableOpacity
                        style={[styles.formInput, styles.roleSelectBtn]}
                        onPress={() => setRolePickerIdx(idx)}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            color: c.role ? '#0F172A' : '#94A3B8',
                            flex: 1,
                          }}
                          numberOfLines={1}
                        >
                          {c.role || 'Role'}
                        </Text>
                        <Feather name="chevron-down" size={14} color="#64748B" />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>

              {/* 10. Has Robotics? + Provider */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Has Robotics? *</Text>
                <YesNoToggle
                  value={visitForm.has_robotics}
                  onChange={(v) =>
                    setVisitForm((f) => ({
                      ...f,
                      has_robotics: v,
                      robotics_provider: v === 'yes' ? f.robotics_provider : '',
                    }))
                  }
                />
              </View>

              {visitForm.has_robotics === 'yes' && (
                <View style={styles.formGroup}>
                  <Text style={styles.inputLabel}>Provided by</Text>
                  <TextInput
                    style={styles.formInput}
                    value={visitForm.robotics_provider}
                    onChangeText={(v) =>
                      setVisitForm((f) => ({ ...f, robotics_provider: v }))
                    }
                    placeholder="e.g. WhiteHat Jr"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              )}

              {/* 11. Lead Interested? * */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Lead Interested? *</Text>
                <YesNoToggle
                  value={visitForm.lead_interested}
                  onChange={(v) =>
                    setVisitForm((f) => ({
                      ...f,
                      lead_interested: v,
                      products_interested: v === 'yes' ? f.products_interested : [],
                    }))
                  }
                />
              </View>

              {/* 12. Product Interested In (multi-select when yes) */}
              {visitForm.lead_interested === 'yes' && (
                <View style={styles.formGroup}>
                  <Text style={styles.inputLabel}>
                    Product Interested In (select all that apply)
                  </Text>
                  <View style={styles.chipsWrap}>
                    {OLL_PRODUCTS.map((p) => {
                      const active = visitForm.products_interested.includes(p.id);
                      return (
                        <TouchableOpacity
                          key={p.id}
                          activeOpacity={0.8}
                          style={[styles.selectChip, active && styles.selectChipActive]}
                          onPress={() => toggleProductInterested(p.id)}
                        >
                          <Text
                            style={[
                              styles.selectChipText,
                              active && styles.selectChipTextActive,
                            ]}
                          >
                            {p.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* 12b. Book Samples Given * + Qty */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Book Samples Given? *</Text>
                <YesNoToggle
                  value={visitForm.book_samples_given}
                  onChange={(v) =>
                    setVisitForm((f) => ({
                      ...f,
                      book_samples_given: v,
                      book_samples_qty: v === 'yes' ? f.book_samples_qty : '',
                    }))
                  }
                />
              </View>

              {visitForm.book_samples_given === 'yes' && (
                <View style={styles.formGroup}>
                  <Text style={styles.inputLabel}>Sample Quantity *</Text>
                  <TextInput
                    style={styles.formInput}
                    value={String(visitForm.book_samples_qty || '')}
                    onChangeText={(v) =>
                      setVisitForm((f) => ({
                        ...f,
                        book_samples_qty: v.replace(/[^0-9]/g, ''),
                      }))
                    }
                    placeholder="e.g. 5"
                    placeholderTextColor="#94A3B8"
                    keyboardType="number-pad"
                  />
                </View>
              )}

              {/* 13. Notes */}
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Notes</Text>
                <TextInput
                  style={[styles.formInput, { minHeight: 72 }]}
                  value={visitForm.notes}
                  onChangeText={(v) => setVisitForm((f) => ({ ...f, notes: v }))}
                  placeholder="Observations, next steps, anything else..."
                  placeholderTextColor="#94A3B8"
                  multiline
                />
              </View>

              {/* 14. Action Points (inline pre-save) */}
              <View style={styles.webSectionBox}>
                <Text style={[styles.webSectionLabel, { marginBottom: 8 }]}>
                  ACTION POINTS (OPTIONAL)
                </Text>

                <Text style={styles.inputLabel}>Add Follow-up (Needs Lead Interested = YES)</Text>
                <View style={styles.formRow}>
                  <TextInput
                    style={[styles.formInput, { flex: 1, marginRight: 6, marginBottom: 8 }]}
                    value={followupDate}
                    onChangeText={setFollowupDate}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor="#94A3B8"
                  />
                  <TextInput
                    style={[styles.formInput, { flex: 1.4, marginBottom: 8 }]}
                    value={followupNote}
                    onChangeText={setFollowupNote}
                    placeholder="Follow-up note"
                    placeholderTextColor="#94A3B8"
                  />
                </View>

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.checkboxRow}
                  onPress={() => setWantEmail((v) => !v)}
                >
                  <Ionicons
                    name={wantEmail ? 'checkbox' : 'square-outline'}
                    size={18}
                    color={wantEmail ? '#2563EB' : '#64748B'}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.checkboxLabel}>Send Email to contact after saving</Text>
                </TouchableOpacity>

                {wantEmail && (
                  <View style={{ marginTop: 8 }}>
                    <View style={styles.chipsWrap}>
                      {EMAIL_TEMPLATES.map((t) => {
                        const active = emailTpl === t.id;
                        return (
                          <TouchableOpacity
                            key={t.id}
                            style={[styles.selectChip, active && styles.selectChipActive]}
                            onPress={() => setEmailTpl(t.id)}
                          >
                            <Text
                              style={[
                                styles.selectChipText,
                                active && styles.selectChipTextActive,
                              ]}
                            >
                              {t.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <TextInput
                      style={[styles.formInput, { marginTop: 8 }]}
                      value={emailTo}
                      onChangeText={setEmailTo}
                      placeholder="Recipient email"
                      placeholderTextColor="#94A3B8"
                      keyboardType="email-address"
                      autoCapitalize="none"
                    />
                  </View>
                )}
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => {
                  setVisitModalVisible(false);
                  resetVisitModalState();
                }}
                disabled={isSubmittingVisit}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSubmitBtn}
                onPress={handleSubmitSchoolVisit}
                disabled={isSubmittingVisit || isUploadingVisitPhoto}
              >
                {isSubmittingVisit ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons
                      name="checkmark"
                      size={16}
                      color="#FFFFFF"
                      style={{ marginRight: 5 }}
                    />
                    <Text style={styles.modalSubmitText}>
                      {editingVisitId ? 'Update Visit' : 'Save Visit'}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Searchable City Selection Sheet (matched with Web CitySearch) */}
        {cityPickerVisible && (
          <View style={styles.rolePickerOverlay}>
            <View style={[styles.rolePickerCard, { maxHeight: '78%' }]}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Select City</Text>
                <TouchableOpacity onPress={() => setCityPickerVisible(false)}>
                  <Ionicons name="close" size={20} color="#64748B" />
                </TouchableOpacity>
              </View>
              <View style={styles.citySearchInputWrap}>
                <Feather name="search" size={14} color="#64748B" style={{ marginRight: 6 }} />
                <TextInput
                  style={styles.citySearchInput}
                  value={citySearchQuery}
                  onChangeText={setCitySearchQuery}
                  placeholder="Search city or state..."
                  placeholderTextColor="#94A3B8"
                  autoFocus={true}
                />
                {citySearchQuery.length > 0 ? (
                  <TouchableOpacity onPress={() => setCitySearchQuery('')}>
                    <Feather name="x" size={14} color="#64748B" />
                  </TouchableOpacity>
                ) : null}
              </View>
              <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
                {citySearchQuery.trim().length > 0 &&
                !filteredCitiesList.some(
                  (c) => (c.name || '').toLowerCase() === citySearchQuery.trim().toLowerCase()
                ) ? (
                  <TouchableOpacity
                    style={[styles.roleOptionRow, { backgroundColor: '#EFF6FF' }]}
                    onPress={() => {
                      const custom = citySearchQuery.trim();
                      setVisitForm((f) => ({ ...f, city: custom }));
                      setCityPickerVisible(false);
                    }}
                  >
                    <Text style={[styles.roleOptionText, { color: '#1D4ED8' }]}>
                      Use "{citySearchQuery.trim()}"
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {filteredCitiesList.map((c) => (
                  <TouchableOpacity
                    key={c.id || c.name}
                    style={[styles.roleOptionRow, styles.cityOptionRow]}
                    onPress={() => {
                      setVisitForm((f) => ({ ...f, city: c.name }));
                      setCityPickerVisible(false);
                    }}
                  >
                    <Text style={styles.roleOptionText}>{c.name}</Text>
                    {c.state ? <Text style={styles.cityStateText}>{c.state}</Text> : null}
                  </TouchableOpacity>
                ))}
                {filteredCitiesList.length === 0 && !citySearchQuery.trim() ? (
                  <Text style={{ padding: 14, color: '#64748B', fontSize: 12 }}>
                    Type a city name above.
                  </Text>
                ) : null}
              </ScrollView>
            </View>
          </View>
        )}

        {/* Contact Role Selection Sheet */}
        {rolePickerIdx !== null && (
          <View style={styles.rolePickerOverlay}>
            <View style={styles.rolePickerCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Select Contact Role</Text>
                <TouchableOpacity onPress={() => setRolePickerIdx(null)}>
                  <Ionicons name="close" size={20} color="#64748B" />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 300 }}>
                {SCHOOL_CONTACT_ROLES.map((r) => (
                  <TouchableOpacity
                    key={r}
                    style={styles.roleOptionRow}
                    onPress={() => {
                      updateContactField(rolePickerIdx, 'role', r);
                      setRolePickerIdx(null);
                    }}
                  >
                    <Text style={styles.roleOptionText}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          </View>
        )}
      </Modal>

      {/* MODAL 3: View Visit Details */}
      <Modal
        visible={viewVisitModal.visible}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setViewVisitModal({ visible: false, reportId: null, visit: null })}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContentCard, { maxHeight: '88%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>{viewVisitModal.visit?.school_name}</Text>
                <Text style={styles.modalSubtitle}>
                  {formatDate(viewVisitModal.visit?.at)} • {formatTime(viewVisitModal.visit?.at)}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setViewVisitModal({ visible: false, reportId: null, visit: null })}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ paddingVertical: 8 }} showsVerticalScrollIndicator={false}>
              {viewVisitModal.visit &&
                renderVisitCard(viewVisitModal.reportId, viewVisitModal.visit, 0)}
            </ScrollView>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setViewVisitModal({ visible: false, reportId: null, visit: null })}
              >
                <Text style={styles.modalCancelText}>Close</Text>
              </TouchableOpacity>
              {viewVisitModal.visit?.school_inquiry_id && (
                <TouchableOpacity
                  style={[styles.modalCancelBtn, styles.crmModalBtn]}
                  onPress={() => {
                    const targetVisit = viewVisitModal.visit;
                    setViewVisitModal({ visible: false, reportId: null, visit: null });
                    handleOpenCrmLead(targetVisit);
                  }}
                >
                  <Text style={styles.crmModalBtnText}>CRM →</Text>
                </TouchableOpacity>
              )}
              {viewVisitModal.visit && (
                <TouchableOpacity
                  style={styles.modalSubmitBtn}
                  onPress={() => {
                    const { reportId, visit } = viewVisitModal;
                    setViewVisitModal({ visible: false, reportId: null, visit: null });
                    openEditVisitModal(reportId, visit);
                  }}
                >
                  <Feather name="edit-2" size={14} color="#FFFFFF" style={{ marginRight: 5 }} />
                  <Text style={styles.modalSubmitText}>Edit Visit</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 4: Add / Edit Meeting Note */}
      <Modal
        visible={meetingModal.visible}
        animationType="fade"
        transparent={true}
        onRequestClose={() =>
          setMeetingModal({ visible: false, reportId: null, visitId: null, schoolName: '' })
        }
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContentCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Add Meeting Note</Text>
                <Text style={styles.modalSubtitle} numberOfLines={1}>
                  {meetingModal.schoolName}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() =>
                  setMeetingModal({
                    visible: false,
                    reportId: null,
                    visitId: null,
                    schoolName: '',
                  })
                }
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={{ paddingVertical: 10 }}>
              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Meeting Report *</Text>
                <TextInput
                  style={[styles.formInput, { minHeight: 80 }]}
                  value={meetingForm.report}
                  onChangeText={(v) => setMeetingForm((m) => ({ ...m, report: v }))}
                  placeholder="Write summary of meeting discussion..."
                  placeholderTextColor="#94A3B8"
                  multiline
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Product Problems Faced</Text>
                <TextInput
                  style={[styles.formInput, { minHeight: 60 }]}
                  value={meetingForm.product_problems}
                  onChangeText={(v) => setMeetingForm((m) => ({ ...m, product_problems: v }))}
                  placeholder="Any issues or concerns raised (optional)"
                  placeholderTextColor="#94A3B8"
                  multiline
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>Next Step</Text>
                <TextInput
                  style={styles.formInput}
                  value={meetingForm.next_step}
                  onChangeText={(v) => setMeetingForm((m) => ({ ...m, next_step: v }))}
                  placeholder="Next action / demo / proposal date"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() =>
                  setMeetingModal({
                    visible: false,
                    reportId: null,
                    visitId: null,
                    schoolName: '',
                  })
                }
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSubmitBtn}
                onPress={handleSubmitMeeting}
                disabled={isSubmittingMeeting}
              >
                {isSubmittingMeeting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSubmitText}>Save Meeting Note</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 5: Checkout Modal */}
      <Modal
        visible={checkoutModalVisible}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setCheckoutModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContentCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={[styles.modalIconWrap, { backgroundColor: '#FEE2E2' }]}>
                  <Feather name="log-out" size={16} color="#DC2626" />
                </View>
                <View style={{ marginLeft: 8 }}>
                  <Text style={styles.modalTitle}>Check Out (End Day)</Text>
                  <Text style={styles.modalSubtitle}>Conclude your field day session</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setCheckoutModalVisible(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={{ paddingVertical: 10 }}>
              <Text style={styles.checkoutPrompt}>
                You logged {activeReport?.school_visits?.length || 0} school visits today.
                Conclude session and calculate total km traveled?
              </Text>

              <View style={styles.formGroup}>
                <Text style={styles.inputLabel}>End-of-day Summary Notes</Text>
                <TextInput
                  style={[styles.formInput, { minHeight: 70 }]}
                  value={checkoutNotes}
                  onChangeText={setCheckoutNotes}
                  placeholder="Summary of today's field visits..."
                  placeholderTextColor="#94A3B8"
                  multiline
                />
              </View>
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setCheckoutModalVisible(false)}
                disabled={isSubmittingCheckout}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalSubmitBtn, { backgroundColor: '#DC2626' }]}
                onPress={handleSubmitCheckout}
                disabled={isSubmittingCheckout}
              >
                {isSubmittingCheckout ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Feather name="check" size={15} color="#FFFFFF" style={{ marginRight: 5 }} />
                    <Text style={styles.modalSubmitText}>Confirm Check Out</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 6: Fullscreen Image Preview */}
      <Modal
        visible={previewImageModal.visible}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setPreviewImageModal({ visible: false, url: null, title: '' })}
      >
        <View style={styles.previewImageOverlay}>
          <TouchableOpacity
            style={styles.previewCloseBtn}
            onPress={() => setPreviewImageModal({ visible: false, url: null, title: '' })}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>

          {previewImageModal.url ? (
            <Image
              source={{ uri: previewImageModal.url }}
              style={styles.previewFullImage}
              resizeMode="contain"
            />
          ) : null}

          <View style={styles.previewCaptionBar}>
            <Text style={styles.previewCaptionTitle}>{previewImageModal.title}</Text>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 12 : 10,
    paddingBottom: 10,
  },
  headerLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  backButton: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  headerPinCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  headerRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  refreshHeaderBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },

  subTabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  subTabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  subTabPillActive: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  subTabLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  subTabLabelActive: {
    color: '#2563EB',
    fontWeight: '700',
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#2563EB',
    marginLeft: 6,
  },
  countBadge: {
    backgroundColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
    marginLeft: 5,
  },
  countBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#475569',
  },

  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  tabContentWrapper: {
    width: '100%',
  },

  readyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 44,
    paddingHorizontal: 24,
    marginTop: 10,
  },
  readyPinCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  readyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
    textAlign: 'center',
  },
  readySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
    maxWidth: 320,
  },
  readyUserTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 22,
  },
  readyUserAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
  },
  readyUserAvatarText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  readyUserNameText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  readyUserEmailText: {
    fontSize: 10,
    color: '#64748B',
  },
  checkInMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 13,
    minWidth: 220,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 3,
  },
  checkInMainBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.2,
  },

  activeDayContainer: {
    width: '100%',
  },
  activeDayBanner: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  activeBannerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  liveIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pulsingBlueDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#2563EB',
    marginRight: 8,
  },
  liveBannerTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  activeTagPill: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  activeTagPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1D4ED8',
    letterSpacing: 0.5,
  },
  activeMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  metricLabel: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 2,
  },
  metricDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#CBD5E1',
  },

  attachedCardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 5,
    elevation: 2,
  },
  attachedCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  attachedTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  attachedTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  attachedImageWrapper: {
    width: '100%',
    height: 200,
    backgroundColor: '#0F172A',
    position: 'relative',
  },
  attachedImage: {
    width: '100%',
    height: '100%',
  },
  zoomPill: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderRadius: 14,
    padding: 6,
  },
  attachedUserBar: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  attachedUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  attachedAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#BFDBFE',
  },
  attachedAvatarText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  attachedUserName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  verifiedCheckCircle: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  attachedUserEmail: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  attachedMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  attachedMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
  },
  attachedMetaText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '500',
  },
  attachedNotesBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 9,
    marginTop: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#2563EB',
  },
  attachedNotesText: {
    fontSize: 11,
    fontStyle: 'italic',
    color: '#334155',
  },

  activeActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
    marginBottom: 16,
  },
  addVisitBtn: {
    flex: 1.4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#182858',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  addVisitBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  checkoutBtn: {
    flex: 0.9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  checkoutBtnText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '700',
  },

  visitsSection: {
    marginTop: 6,
  },
  visitsSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionHeading: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  emptyVisitsBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyVisitsTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginTop: 8,
  },
  emptyVisitsSub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 16,
  },

  visitCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  visitCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  visitSchoolName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  visitCityText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  visitActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconActionBtn: {
    padding: 5,
    borderRadius: 6,
    backgroundColor: '#F8FAFC',
  },
  crmLinkPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  crmLinkPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#4338CA',
  },
  crmModalBtn: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  crmModalBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4338CA',
  },
  badgesWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 8,
  },
  visitBadgeChip: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  visitBadgeChipText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  visitMetaLine: {
    marginTop: 8,
    fontSize: 12,
    color: '#334155',
  },
  visitMetaBold: {
    fontWeight: '700',
    color: '#0F172A',
  },
  productsChipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 7,
  },
  visitContactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 7,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  visitContactText: {
    fontSize: 11,
    color: '#475569',
    flex: 1,
  },
  visitNotesRow: {
    marginTop: 8,
  },
  visitNotesText: {
    fontSize: 11.5,
    color: '#334155',
    fontStyle: 'italic',
  },

  meetingBox: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
  },
  meetingTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#182858',
    marginBottom: 4,
  },
  meetingBody: {
    fontSize: 12,
    color: '#334155',
    lineHeight: 17,
  },
  meetingIssues: {
    fontSize: 11.5,
    color: '#DC2626',
    marginTop: 4,
  },
  meetingNext: {
    fontSize: 11.5,
    color: '#1D4ED8',
    marginTop: 4,
    fontWeight: '600',
  },
  meetingEditLink: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  meetingBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#2563EB',
  },
  meetingAddBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
  },
  meetingAddBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#182858',
  },

  historyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  refreshBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  reportHistoryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 14,
  },
  reportTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  reportUserName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  reportDateText: {
    fontSize: 11,
    color: '#64748B',
  },
  reportStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusBadgeOpen: {
    backgroundColor: '#DBEAFE',
  },
  statusBadgeClosed: {
    backgroundColor: '#F1F5F9',
  },
  reportStatusText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  statusTextOpen: {
    color: '#1D4ED8',
  },
  statusTextClosed: {
    color: '#64748B',
  },
  reportMetricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingVertical: 8,
    marginVertical: 4,
  },
  reportMetricCell: {
    alignItems: 'center',
  },
  reportMetricNum: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  reportMetricLabel: {
    fontSize: 9.5,
    color: '#64748B',
    marginTop: 1,
  },
  reportMetricDivider: {
    width: 1,
    height: 18,
    backgroundColor: '#E2E8F0',
  },
  historyVisitsList: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  historyVisitsTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 6,
  },
  historyVisitsChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  historySchoolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  historySchoolChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#1E293B',
  },

  calendarCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
  },
  calendarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  currentMonthBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
  },
  currentMonthText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#2563EB',
  },
  calendarStatsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 18,
  },
  calendarStatBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  calendarStatNum: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  calendarStatLabel: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '600',
  },
  calendarAgendaList: {
    marginTop: 6,
  },
  agendaHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: '#475569',
    marginBottom: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  agendaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  agendaDateBox: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  agendaDateDay: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  agendaDateMonth: {
    fontSize: 9,
    fontWeight: '700',
    color: '#64748B',
    textTransform: 'uppercase',
  },
  agendaItemTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  agendaItemSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  agendaThumbnail: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: '#E2E8F0',
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  modalContentCard: {
    width: '100%',
    maxWidth: 500,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: 11,
    color: '#64748B',
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalUserIdentityStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    marginVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalUserName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  modalUserRole: {
    fontSize: 10.5,
    color: '#64748B',
  },
  photoPickerBox: {
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    borderStyle: 'dashed',
    borderRadius: 14,
    backgroundColor: '#F0F6FF',
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginVertical: 10,
  },
  pickerBoxTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 8,
  },
  pickerBoxSub: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 14,
  },
  cameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingVertical: 10,
  },
  cameraBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  uploadingOverlay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderRadius: 8,
    padding: 8,
    marginTop: 6,
  },
  uploadingText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 6,
  },
  retakeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  retakeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563EB',
  },

  webSectionBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    padding: 12,
    marginBottom: 12,
  },
  webSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  webSectionLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.6,
  },
  webSectionHint: {
    fontSize: 11.5,
    color: '#64748B',
    fontStyle: 'italic',
    marginTop: 6,
  },
  smallCameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#182858',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  smallCameraBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  smallOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  smallOutlineBtnText: {
    color: '#2563EB',
    fontSize: 11.5,
    fontWeight: '700',
  },
  visitFormPhotoThumb: {
    width: 120,
    height: 120,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  coordsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  coordsText: {
    fontSize: 11,
    color: '#475569',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  openMapsLink: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  coordsBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#1D4ED8',
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cityDropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cityDropdownTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  citySearchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginVertical: 10,
  },
  citySearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 0,
  },
  cityOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  cityStateText: {
    fontSize: 11,
    color: '#64748B',
    marginLeft: 8,
  },

  formGroup: {
    marginBottom: 12,
  },
  formRow: {
    flexDirection: 'row',
  },
  inputLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 5,
  },
  formInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  selectChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  selectChipActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#2563EB',
  },
  selectChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  selectChipTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  addContactLink: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  addContactLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563EB',
  },
  contactCardBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
  },
  contactCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  contactCardTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  roleSelectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rolePickerOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 50,
  },
  rolePickerCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
  },
  roleOptionRow: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  roleOptionText: {
    fontSize: 13.5,
    color: '#0F172A',
    fontWeight: '600',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  checkboxLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },

  toggleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  toggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingVertical: 9,
  },
  toggleBtnActive: {
    backgroundColor: '#2563EB',
  },
  toggleBtnActiveRed: {
    backgroundColor: '#DC2626',
  },
  toggleBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  toggleBtnTextActive: {
    color: '#FFFFFF',
  },

  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  modalCancelText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  modalSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  modalSubmitBtnDisabled: {
    backgroundColor: '#94A3B8',
    opacity: 0.7,
  },
  modalSubmitText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  checkoutPrompt: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
    marginBottom: 12,
  },

  previewImageOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  previewCloseBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 48 : 32,
    right: 20,
    zIndex: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewFullImage: {
    width: '94%',
    height: '75%',
  },
  previewCaptionBar: {
    position: 'absolute',
    bottom: 30,
    alignItems: 'center',
  },
  previewCaptionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },

  // ── Web-Admin matched Reports & Calendar styles ──────────────────────────
  filtersBarCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 12,
  },
  filterMiniLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
  },
  monthFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  monthStepper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  monthStepBtn: {
    padding: 4,
  },
  monthStepValue: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  memberFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    marginRight: 6,
  },
  memberFilterPillActive: {
    backgroundColor: '#182858',
  },
  memberFilterText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  memberFilterTextActive: {
    color: '#FFFFFF',
  },
  kpiStripGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  kpiMiniCard: {
    flexGrow: 1,
    minWidth: '30%',
    borderRadius: 10,
    padding: 10,
  },
  kpiMiniLabel: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '600',
  },
  kpiMiniVal: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
  },
  calWeekRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  calWeekHeader: {
    flex: 1,
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    textTransform: 'uppercase',
  },
  calGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calCellEmpty: {
    width: '14.285%',
    aspectRatio: 0.9,
  },
  calCell: {
    width: '14.285%',
    aspectRatio: 0.9,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
    borderRadius: 6,
    padding: 3,
    justifyContent: 'space-between',
  },
  calCellHasVisits: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  calCellSelected: {
    borderColor: '#182858',
    borderWidth: 2,
  },
  calCellDayNum: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#334155',
  },
  calCellFooter: {
    alignItems: 'flex-start',
  },
  calVisitsCount: {
    fontSize: 9,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  calDotsRow: {
    flexDirection: 'row',
    gap: 2,
    marginTop: 1,
  },
  calUserDot: {
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  calUserDotText: {
    fontSize: 6.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  selectedDayPanel: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  userGroupBlock: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    overflow: 'hidden',
    marginBottom: 14,
  },
  userGroupHeader: {
    backgroundColor: '#182858',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  userGroupAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userGroupAvatarText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  userGroupName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  userGroupSub: {
    color: '#BFDBFE',
    fontSize: 11,
  },
  userGroupBadge: {
    backgroundColor: '#C82020',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  userGroupBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
  dayGroupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
    overflow: 'hidden',
  },
  dayGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    backgroundColor: '#F8FAFC',
  },
  dayGroupDate: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  dayGroupMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  dayGroupBody: {
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  dayReportBlock: {
    marginBottom: 12,
  },
  dayReportUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  deleteCheckinText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
  smallCheckinThumb: {
    width: 84,
    height: 84,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 8,
  },
});

export default React.memo(FieldVisitScreen);
