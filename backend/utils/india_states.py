"""
India States & Union Territories city-to-state resolver.
Used to infer an Indian State/UT from telecalling `city` strings
(including districts, suburbs, tehsils, aliases, typos, and multi-segment addresses).
"""
import re
from typing import Dict, Optional

# Canonical list of Indian States & Union Territories
INDIAN_STATES = [
    "Andhra Pradesh",
    "Arunachal Pradesh",
    "Assam",
    "Bihar",
    "Chhattisgarh",
    "Goa",
    "Gujarat",
    "Haryana",
    "Himachal Pradesh",
    "Jharkhand",
    "Karnataka",
    "Kerala",
    "Madhya Pradesh",
    "Maharashtra",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Odisha",
    "Punjab",
    "Rajasthan",
    "Sikkim",
    "Tamil Nadu",
    "Telangana",
    "Tripura",
    "Uttar Pradesh",
    "Uttarakhand",
    "West Bengal",
    "Delhi",
    "Chandigarh",
    "Jammu & Kashmir",
    "Ladakh",
    "Puducherry",
    "Andaman & Nicobar Islands",
    "Dadra & Nagar Haveli and Daman & Diu",
    "Lakshadweep",
]

# State aliases / direct state names inside city fields (checked right-to-left or explicitly)
_STATE_ALIASES: Dict[str, str] = {
    "andhra pradesh": "Andhra Pradesh",
    "andhra": "Andhra Pradesh",
    "arunachal pradesh": "Arunachal Pradesh",
    "assam": "Assam",
    "bihar": "Bihar",
    "chhattisgarh": "Chhattisgarh",
    "chattisgarh": "Chhattisgarh",
    "goa": "Goa",
    "gujarat": "Gujarat",
    "gujrat": "Gujarat",
    "haryana": "Haryana",
    "himachal pradesh": "Himachal Pradesh",
    "himachal": "Himachal Pradesh",
    "jharkhand": "Jharkhand",
    "karnataka": "Karnataka",
    "kerala": "Kerala",
    "madhya pradesh": "Madhya Pradesh",
    "maharashtra": "Maharashtra",
    "manipur": "Manipur",
    "meghalaya": "Meghalaya",
    "mizoram": "Mizoram",
    "nagaland": "Nagaland",
    "odisha": "Odisha",
    "orissa": "Odisha",
    "punjab": "Punjab",
    "pb": "Punjab",
    "rajasthan": "Rajasthan",
    "sikkim": "Sikkim",
    "tamil nadu": "Tamil Nadu",
    "tamilnadu": "Tamil Nadu",
    "telangana": "Telangana",
    "tripura": "Tripura",
    "uttar pradesh": "Uttar Pradesh",
    "uttarakhand": "Uttarakhand",
    "uttaranchal": "Uttarakhand",
    "west bengal": "West Bengal",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "ncr": "Delhi",
    "chandigarh": "Chandigarh",
    "jammu and kashmir": "Jammu & Kashmir",
    "jammu & kashmir": "Jammu & Kashmir",
    "j&k": "Jammu & Kashmir",
    "ladakh": "Ladakh",
    "puducherry": "Puducherry",
    "pondicherry": "Puducherry",
    "andaman": "Andaman & Nicobar Islands",
    "lakshadweep": "Lakshadweep",
    "dadra": "Dadra & Nagar Haveli and Daman & Diu",
    "daman": "Dadra & Nagar Haveli and Daman & Diu",
}

# Fix common OCR / Excel whitespace / spelling typos before lookup
_TYPO_REPLACEMENTS = {
    "chandigar h": "chandigarh",
    "kurukshet ra": "kurukshetra",
    "hanumanga rh": "hanumangarh",
    "malerkotl a": "malerkotla",
    "saharanpu r": "saharanpur",
    "moh ali": "mohali",
    "mmohali": "mohali",
    "baglore": "bengaluru",
    "bengalore": "bengaluru",
    "bangalore": "bengaluru",
    "fridkot": "faridkot",
    "fazika": "fazilka",
    "ludhyana": "ludhiana",
    "firozpur": "ferozepur",
    "mjumbai": "mumbai",
    "mira bhayanda": "mira bhayandar",
    "panve": "panvel",
    "unna": "una",
    "tankarav": "tankara",
    "sri gangannagar": "sri ganganagar",
    "sr.muktsar sahib": "sri muktsar sahib",
    "shri muktsar sahib": "sri muktsar sahib",
    "sri mukatsar sahib": "sri muktsar sahib",
    "taran tarn": "tarn taran",
    "nasik": "nashik",
    "dombivali": "dombivli",
    "buldana": "buldhana",
    "raigarh(mh)": "raigad",
    "nawan shahar": "nawanshahr",
    "roopnagar": "rupnagar",
    "deoli": "delhi",
}

# State -> tuple of cities, districts, suburbs, towns, and local aliases (lowercase keys)
_STATE_CITY_GROUPS: Dict[str, tuple] = {
    "Andhra Pradesh": (
        "visakhapatnam", "vizag", "vijayawada", "guntur", "nellore", "kurnool",
        "rajahmundry", "tirupati", "kakinada", "kadapa", "cuddapah", "anantapur",
        "vizianagaram", "eluru", "ongole", "nandyal", "chittoor", "machilipatnam",
        "tenali", "proddatur", "hindupur", "bhimavaram", "srikakulam", "madanapalle",
        "amaravati", "amalapuram", "amala puram", "east godavari", "west godavari",
        "ichapuram", "ichchapuram", "velivennu", "gudur", "tadepalligudem", "tadipatri",
    ),
    "Arunachal Pradesh": (
        "itanagar", "naharlagun", "pasighat", "tawang", "ziro", "bomdila",
    ),
    "Assam": (
        "guwahati", "silchar", "dibrugarh", "jorhat", "nagaon", "tinsukia",
        "tezpur", "bongaigaon", "sivasagar", "sibsagar", "golaghat", "karimganj",
        "lakhimpur", "barpeta", "dhubri", "diphu", "goalpara", "hailakandi",
    ),
    "Bihar": (
        "patna", "gaya", "bhagalpur", "muzaffarpur", "darbhanga", "purnia",
        "arrah", "begusarai", "katihar", "munger", "chapra", "chhapra",
        "saharsa", "sitamarhi", "hajipur", "bihar sharif", "sasaram", "dehri",
        "siwan", "motihari", "bettiah", "samastipur", "kishanganj", "barbigha",
        "mohania", "kaimur", "buxar", "jehanabad", "nawada", "jamui", "madhubani",
        "supaul", "araria", "madhepura", "khagaria", "lakhisarai", "sheikhpura",
        "banka", "gopalganj", "vaishali", "nalanda", "rohtas",
    ),
    "Chhattisgarh": (
        "raipur", "bhilai", "bilaspur", "korba", "durg", "raigarh",
        "rajnandgaon", "jagdalpur", "ambikapur", "dhamtari", "mahasamund",
        "chirmiri", "bhatapara", "kanker", "kawardha",
    ),
    "Goa": (
        "panaji", "panjim", "vasco da gama", "vasco", "margao", "madgaon",
        "mapusa", "ponda", "sanquelim", "bicholim", "calangute", "porvorim",
    ),
    "Gujarat": (
        "ahmedabad", "surat", "vadodara", "baroda", "rajkot", "bhavnagar",
        "jamnagar", "junagadh", "gandhinagar", "gandhidham", "kutch", "anand",
        "navsari", "morbi", "nadiad", "surendranagar", "bharuch", "mehsana",
        "bhuj", "porbandar", "palanpur", "valsad", "vapi", "ankleshwar",
        "godhra", "dahod", "veraval", "amreli", "botad", "patan", "sanand",
        "tankara", "kalol", "jetpur", "gondal", "dwarka", "himmatnagar",
    ),
    "Haryana": (
        "faridabad", "gurugram", "gurgaon", "panipat", "ambala", "yamunanagar",
        "rohtak", "hisar", "hissar", "karnal", "sonipat", "sonepat", "panchkula",
        "bhiwani", "sirsa", "bahadurgarh", "rewari", "kurukshetra", "kaithal",
        "jind", "jhajjar", "fatehabad", "palwal", "narnaul", "mahendragarh",
        "charkhi dadri", "nuh", "mewat", "tohana", "pehowa", "shahbad",
        "shahabad markanda", "barwala", "barara", "uklana", "mandi adampur",
        "agroha", "ismailabad", "siwani", "balsamand", "bandaheri", "bidwan",
        "chodhariwas", "dhansu", "isharwal", "jakhod khera", "juglan", "kabrel",
        "kalwas", "kamiri", "karwasa", "khariya", "kheri barki", "kohli",
        "krori", "kulana", "ladwi", "mahabir colony", "matarshyam", "panihari",
        "petwad", "ramayan", "sisai", "sulkhani", "telanwali", "umra", "asrawa", "asrawan",
        "bahbalpur", "bhabalpur", "dubeta village", "dubeta", "sidhan", "harikot",
        "naya gaoun", "nayagaon", "shahpur", "sahpur",
    ),
    "Himachal Pradesh": (
        "shimla", "dharamshala", "solan", "mandi", "baddi", "kullu",
        "chamba", "kangra", "kinnaur", "sirmaur", "sirmour", "una",
        "hamirpur", "bilaspur hp", "palampur", "nahan", "paonta sahib",
        "sundarnagar", "manali", "dalhousie", "keylong", "bhuntar",
    ),
    "Jharkhand": (
        "ranchi", "jamshedpur", "dhanbad", "bokaro", "hazaribagh", "deoghar",
        "giridih", "ramgarh", "phusro", "medininagar", "daltonganj", "dumka",
        "chaibasa", "adityapur", "chakradharpur", "godda", "gumla", "chatra",
    ),
    "Karnataka": (
        "bengaluru", "bangalore", "mysore", "mysuru", "hubli", "hubballi",
        "mangalore", "mangaluru", "belgaum", "belagavi", "gulbarga", "kalaburagi",
        "davangere", "davanagere", "bellary", "ballari", "shimoga", "shivamogga",
        "tumkur", "tumakuru", "udupi", "bijapur", "vijayapura", "vijayapur",
        "hassan", "bidar", "raichur", "dharwad", "bagalkot", "chitradurga",
        "hospet", "hosapete", "gadag", "kolar", "mandya", "chikmagalur",
        "karwar", "bhatkal", "doddaballapur", "doddaballapura", "savanur",
        "ranebennur", "koppal", "yadgir", "chamarajanagar", "madikeri",
    ),
    "Kerala": (
        "thiruvananthapuram", "trivandrum", "tvm", "kochi", "cochin", "ernakulam",
        "kozhikode", "calicut", "thrissur", "trichur", "kollam", "quilon",
        "alappuzha", "alleppey", "kannur", "cannanore", "palakkad", "palghat",
        "kottayam", "malappuram", "irinjalakuda", "kasaragod", "pathanamthitta",
        "idukki", "wayanad", "kalpetta", "munnar", "guruvayur", "thalassery",
    ),
    "Madhya Pradesh": (
        "indore", "bhopal", "jabalpur", "gwalior", "ujjain", "sagar",
        "dewas", "satna", "ratlam", "rewa", "murwara", "katni", "singrauli",
        "burhanpur", "khandwa", "bhind", "chhindwara", "guna", "shivpuri",
        "vidisha", "damoh", "mandsaur", "neemuch", "itarsi", "chhatarpur",
        "khargone", "kasrawad", "mhow", "morena", "seoni", "betul", "balaghat",
        "hoshangabad", "narmadapuram", "datia", "shajapur", "raisen", "sehore",
        "dhar", "pithampur", "shahdol", "umaria", "mandla", "tikamgarh",
    ),
    "Maharashtra": (
        "mumbai", "bombay", "pune", "nagpur", "thane", "nashik", "aurangabad",
        "chhatrapati sambhajinagar", "chh. sambhajinagar", "sambhajinagar",
        "solapur", "kolhapur", "navi mumbai", "amravati", "sangli",
        "pimpri-chinchwad", "pimpri chinchwad", "pimpri", "chinchwad",
        "akola", "latur", "dhule", "ahmednagar", "ahilyanagar", "chandrapur",
        "parbhani", "jalgaon", "bhiwandi", "jalna", "nanded", "osmanabad",
        "dharashiv", "ratnagiri", "satara", "beed", "wardha", "yavatmal", "bhandara",
        "buldhana", "vasai-virar", "vasai", "virar", "mira-bhayandar",
        "mira bhayandar", "mira road", "mira rd", "bhayandar", "kalyan",
        "ulhasnagar", "dombivli", "ambernath", "badlapur", "palghar",
        "boisar", "raigad", "panvel", "new panvel", "airoli", "vashi",
        "kharghar", "khargar", "koparkhairane", "koperkhairne", "nerul",
        "belapur", "seawoods", "andheri", "bandra", "borivali", "chembur",
        "colaba", "dadar", "ghatkopar", "goregaon", "kandivali", "kurla",
        "mulund", "parel", "powai", "santacruz", "vile parle", "malad",
        "dahisar", "bhandup", "vikhroli", "matunga", "sion", "wadala",
        "kalwa", "kalher", "murbad", "titwala", "vasind", "neral",
        "naigaon", "lonavala", "chakan", "bhosari", "indapur", "jejuri",
        "manchar", "shirur", "shikrapur", "amanora", "hadapsar", "hinjewadi",
        "kothrud", "baner", "wakad", "panchgani", "phaltan", "karad",
        "kopargaon", "shirdi", "ambajogai", "bhusawal", "chalisgaon",
        "devlali", "malegaon", "tuljapur", "jath", "karanja lad", "madhavnagar",
        "madrup", "pethnaka", "baradgaon", "bharvir khurd", "zadpoli",
        "baramati", "gondia", "hingoli", "washim", "nandurbar", "sindhudurg",
        "alibag", "alibaug", "karjat", "khopoli", "mahad", "chiplun", "miraj",
        "ichalkaranji", "pandharpur",
    ),
    "Manipur": ("imphal", "thoubal", "bishnupur", "churachandpur"),
    "Meghalaya": ("shillong", "tura", "jowai", "nongpoh"),
    "Mizoram": ("aizawl", "lunglei", "champhai"),
    "Nagaland": ("kohima", "dimapur", "mokokchung", "tuensang"),
    "Odisha": (
        "bhubaneswar", "cuttack", "rourkela", "brahmapur", "berhampur",
        "sambalpur", "puri", "balasore", "bhadrak", "baripada", "jharsuguda",
        "bargarh", "kakatpur", "paradip", "koraput", "rayagada", "angul",
        "dhenkanal", "jajpur", "kendrapara", "balangir", "kalahandi",
    ),
    "Punjab": (
        "ludhiana", "amritsar", "jalandhar", "patiala", "bathinda", "bhatinda",
        "pathankot", "hoshiarpur", "batala", "moga", "mohali", "sas nagar",
        "abohar", "phagwara", "barnala", "faridkot", "fatehgarh sahib",
        "fatehgarh", "fazilka", "ferozepur", "gurdaspur", "kapurthala",
        "malerkotla", "mansa", "muktsar", "sri muktsar sahib", "nawanshahr",
        "sbs nagar", "s.b.s. nagar", "rupnagar", "ropar", "sangrur",
        "tarn taran", "khanna", "rajpura", "malout", "jagraon", "mukerian",
        "dasuya", "nabha", "nakodar", "phillaur", "goraya", "bhogpur",
        "adampur", "amloh", "apra", "aulakh", "banga", "behrampur",
        "chamkaur sahib", "dhandari kalan", "kalitrawan", "khanouri", "lalru", "dahuya",
        "morinda", "patran", "patti", "rara sahib", "shahkot", "nurmahal",
        "jandiala guru", "gurdaspur", "zirakpur", "kharar", "kurali", "derabassi",
        "samrala", "sunam", "dhuri", "kotkapura", "firozpur",
    ),
    "Rajasthan": (
        "jaipur", "jodhpur", "kota", "bikaner", "ajmer", "udaipur", "bhilwara",
        "alwar", "bharatpur", "sikar", "sri ganganagar", "ganganagar", "pali",
        "beawar", "hanumangarh", "gangapur city", "churu", "jhunjhunu",
        "sawai madhopur", "tonk", "barmer", "jaisalmer", "pilani", "rani",
        "chittorgarh", "bundi", "baran", "banswara", "dungarpur", "jalore",
        "nagaur", "dausa", "karauli", "pratapgarh", "bhiwadi", "neemrana",
        "kishangarh", "makrana", "sujangarh", "pushkar", "mount abu",
    ),
    "Sikkim": ("gangtok", "namchi", "mangan", "gyalshing"),
    "Tamil Nadu": (
        "chennai", "madras", "coimbatore", "madurai", "tiruchirappalli", "trichy",
        "salem", "tirunelveli", "tiruppur", "vellore", "erode", "thoothukudi",
        "tuticorin", "dindigul", "thanjavur", "ranipet", "sivakasi", "karur",
        "udhagamandalam", "ooty", "hosur", "nagercoil", "kancheepuram",
        "kanchipuram", "kumarapalayam", "ariyalur", "kovilpatti", "krishnagiri",
        "sriperumbudur", "ambattur", "avadi", "tambaram", "chengalpattu",
        "pollachi", "namakkal", "cuddalore", "nagapattinam", "tiruvannamalai",
        "villupuram", "virudhunagar", "theni", "kanyakumari", "karaikudi",
    ),
    "Telangana": (
        "hyderabad", "warangal", "hanumakonda", "hanamkonda", "nizamabad",
        "karimnagar", "khammam", "ramagundam", "secunderabad", "mahbubnagar",
        "mahabubnagar", "nalgonda", "adilabad", "suryapet", "mancherial",
        "kalwakurthy", "kotra", "siddipet", "medak", "sangareddy", "miryalaguda",
        "nirmal", "jagtial", "vikarabad", "kompally", "gachibowli", "madhapur",
    ),
    "Tripura": ("agartala", "udaipur tripura", "dharmanagar", "kailashahar"),
    "Uttar Pradesh": (
        "lucknow", "kanpur", "ghaziabad", "agra", "varanasi", "banaras",
        "meerut", "prayagraj", "allahabad", "noida", "greater noida",
        "gautam buddh nagar", "gautam buddha nagar", "bareilly", "aligarh",
        "moradabad", "saharanpur", "gorakhpur", "firozabad", "jhansi",
        "muzaffarnagar", "mathura", "rampur", "shahjahanpur", "farrukhabad",
        "hapur", "etawah", "mirzapur", "bulandshahr", "sambhal", "amroha",
        "hardoi", "fatehpur", "raebareli", "orai", "sitapur", "bahraich",
        "modinagar", "unnao", "jaunpur", "lakhimpur", "hathras", "banda",
        "pilibhit", "barabanki", "khurja", "gonda", "ayodhya", "faizabad",
        "vrindavan", "ballia", "kushinagar", "mau", "sultanpur", "azamgarh",
        "basti", "deoria", "ghazipur", "pratapgarh up", "bijnor", "budaun",
        "mainpuri", "etah", "lalitpur", "sonbhadra",
    ),
    "Uttarakhand": (
        "dehradun", "haridwar", "roorkee", "haldwani", "rudrapur", "kashipur",
        "rishikesh", "kotdwar", "nainital", "almora", "pithoragarh", "mussoorie",
        "tehri", "uttarkashi", "chamoli", "udhamsingh nagar",
    ),
    "West Bengal": (
        "kolkata", "calcutta", "asansol", "siliguri", "durgapur", "bardhaman",
        "burdwan", "malda", "baharampur", "habra", "kharagpur", "shantipur",
        "raiganj", "darjeeling", "jalpaiguri", "bankura", "howrah", "hooghly",
        "north 24 parganas", "south 24 parganas", "uttar dinajpur", "dakshin dinajpur",
        "beldanga", "murshidabad", "nadia", "purulia", "birbhum", "cooch behar",
        "midnapore", "medinipur", "haldia", "serampore", "krishnanagar", "kalimpong",
    ),
    "Delhi": (
        "new delhi", "delhi", "dwarka", "rohini", "saket", "janakpuri",
        "pitampura", "laxmi nagar", "karol bagh", "vasant kunj", "connaught place",
        "shahdara", "najafgarh", "narela", "mehruali", "mehrauli",
    ),
    "Chandigarh": ("chandigarh",),
    "Jammu & Kashmir": (
        "srinagar", "jammu", "kathua", "shopian", "anantnag", "baramulla",
        "udhampur", "pulwama", "kupwara", "rajouri", "poonch", "samba",
    ),
    "Ladakh": ("leh", "kargil"),
    "Puducherry": ("puducherry", "pondicherry", "karaikal", "mahe", "yanam"),
    "Andaman & Nicobar Islands": ("port blair",),
    "Dadra & Nagar Haveli and Daman & Diu": ("silvassa", "daman", "diu"),
    "Lakshadweep": ("kavaratti",),
}

# Prebuild flat lookup: token -> State
STATIC_CITY_TO_STATE: Dict[str, str] = {}
for _st, _cities in _STATE_CITY_GROUPS.items():
    for _c in _cities:
        STATIC_CITY_TO_STATE[_c.lower()] = _st

# Ambiguous city tokens that should defer to explicit state hints first
# (e.g., "Aurangabad, Bihar" -> Bihar; bare "Aurangabad" -> Maharashtra;
#  "Karol Bagh, ... Jalandhar" -> Jalandhar / Punjab, not Delhi!)
_POSTAL_PATTERNS = (
    (re.compile(r"\b11\d{4}\b"), "Delhi"),
    (re.compile(r"\b4[0-4]\d{4}\b"), "Maharashtra"),
    (re.compile(r"\b14\d{4}\b"), "Punjab"),
    (re.compile(r"\b15\d{4}\b"), "Punjab"),
    (re.compile(r"\b16\d{4}\b"), "Chandigarh"),
    (re.compile(r"\b12\d{4}\b"), "Haryana"),
    (re.compile(r"\b13\d{4}\b"), "Haryana"),
    (re.compile(r"\b78\d{4}\b"), "Assam"),
)

# Pre-sorted city/state keywords (longest first) for regex boundary matching
_ALL_CITY_KEYS_DESC = sorted(STATIC_CITY_TO_STATE.keys(), key=len, reverse=True)
_ALL_STATE_KEYS_DESC = sorted(_STATE_ALIASES.keys(), key=len, reverse=True)


def _normalize_text(raw: str) -> str:
    txt = re.sub(r"[\r\n]+", " ", str(raw or ""))
    txt = re.sub(r"\s+", " ", txt).strip().lower()
    if not txt:
        return ""
    for typo, fix in _TYPO_REPLACEMENTS.items():
        if txt == typo:
            return fix
        txt = re.sub(rf"\b{re.escape(typo)}\b", fix, txt)
    return txt


def resolve_indian_state(city_text: Optional[str], extra_city_map: Optional[Dict[str, str]] = None) -> Optional[str]:
    """
    Resolve an Indian State / UT name from a telecalling `city` value.
    Checks:
      1. Exact match against dynamic `extra_city_map` (from db.cities) + static dictionary
      2. Explicit state/UT name in comma/paren segments (right-to-left, so 'Aurangabad, Bihar' -> 'Bihar')
      3. City/district match in comma/paren/ampersand segments (right-to-left, so 'Karol Bagh, Jalandhar' -> 'Punjab')
      4. Longest-first whole-word token match in cleaned string + postal code hints
    Returns canonical State/UT name or None if unmapped/empty.
    """
    norm = _normalize_text(city_text or "")
    if not norm:
        return None

    combined: Dict[str, str] = STATIC_CITY_TO_STATE
    if extra_city_map:
        # Static overrides/additions + DB cities (prefer static normalized names if duplicate)
        merged = dict(extra_city_map)
        merged.update(STATIC_CITY_TO_STATE)
        combined = merged

    # 1. Exact city or state match
    if norm in _STATE_ALIASES:
        return _STATE_ALIASES[norm]
    if norm in combined:
        return combined[norm]

    # 2. Segment scan right-to-left (handles ", Jalandhar", "Ambernath, Thane", "Aurangabad, Bihar", "Pathankot ( Punjab)")
    segments = [s.strip(" .-/()") for s in re.split(r"[,&|/()]|\band\b", norm) if s.strip(" .-/()")]
    for seg in reversed(segments):
        if seg in _STATE_ALIASES:
            return _STATE_ALIASES[seg]
    for seg in reversed(segments):
        if seg in combined:
            return combined[seg]

    # 3. Check explicit state keywords right-to-left inside text (e.g. "Gandhidham kutch gujarat", "Assam 785667")
    best_state_pos = -1
    best_state: Optional[str] = None
    for st_key in _ALL_STATE_KEYS_DESC:
        # Skip tiny 2-letter aliases unless delimited cleanly in parens or standalone word
        if len(st_key) <= 3 and st_key not in ("goa", "ncr"):
            m = re.search(rf"(?:^|[\s,(]){re.escape(st_key)}(?:$|[\s,.)])", norm)
        else:
            m = re.search(rf"\b{re.escape(st_key)}\b", norm)
        if m and m.start() >= best_state_pos:
            best_state_pos = m.start()
            best_state = _STATE_ALIASES[st_key]
    if best_state:
        return best_state

    # 4. Word-boundary city match preferring rightmost city mention (address tail usually holds the city)
    best_city_pos = -1
    best_city_state: Optional[str] = None
    all_keys = _ALL_CITY_KEYS_DESC if not extra_city_map else sorted(combined.keys(), key=len, reverse=True)
    for c_key in all_keys:
        if len(c_key) < 3:
            continue
        for m in re.finditer(rf"\b{re.escape(c_key)}\b", norm):
            if m.start() > best_city_pos or (m.start() == best_city_pos and len(c_key) > 4):
                best_city_pos = m.start()
                best_city_state = combined[c_key]
    if best_city_state:
        return best_city_state

    # 5. Postal code fallback
    for pat, st_name in _POSTAL_PATTERNS:
        if pat.search(norm):
            return st_name

    return None
