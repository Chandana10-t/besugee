export const COLLEGES_DIRECTORY = [
  'Vemana Institute of Technology',
  'RV College of Engineering',
  'BMS College of Engineering',
  'PES University',
  'NITK Surathkal',
  'IIT Bombay',
  'IIT Madras',
  'VIT Vellore',
  'Anna University',
  'Christ University',
  'Delhi University',
  'Stanford University',
  'MIT',
  'UC Berkeley',
  'University of Washington',
  'Georgia Tech',
];

const COLLEGE_ALIASES = {
  vemana: 'vemana institute of technology',
  'vemana institute of technology': 'vemana institute of technology',
  'vemana college': 'vemana institute of technology',
  'vemana it': 'vemana institute of technology',
  'vemana inst of tech': 'vemana institute of technology',
  vkit: 'vemana institute of technology',
};

export function normalizeCollegeKey(collegeName) {
  const cleaned = String(collegeName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return COLLEGE_ALIASES[cleaned] || cleaned;
}

export function canonicalCollegeDisplay(collegeName) {
  const cleaned = String(collegeName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const key = normalizeCollegeKey(cleaned);
  if (key === 'vemana institute of technology') {
    return 'Vemana Institute of Technology';
  }
  const match = COLLEGES_DIRECTORY.find((c) => c.toLowerCase() === key);
  return match || cleaned;
}

export function areSameCollege(a, b) {
  const ka = normalizeCollegeKey(a);
  const kb = normalizeCollegeKey(b);
  return Boolean(ka && kb && ka === kb);
}

export const MOMENT_MOODS = [
  'Campus Fest',
  'Road Trip',
  'Study Session',
  'Celebration',
  'Throwback',
  'Daily Glow',
];

export const MOMENT_REACTION_EMOJIS = ['🔥', '💛', '✨', '🥳', '🥹'];

export const BESUGE_PRESET_MEDIA = [
  {
    label: 'Rooftop Golden Hour',
    url: './assets/images/besuge_rooftop_hangout_1795669288170.jpg',
    mediaType: 'image',
  },
  {
    label: 'Cafe Sketchbook',
    url: './assets/images/besuge_bookshop_desk_1795669288020.jpg',
    mediaType: 'image',
  },
  {
    label: 'Indie Concert Night',
    url: './assets/images/besuge_neon_concert_1795669288992.jpg',
    mediaType: 'image',
  },
  {
    label: 'Park Picnic',
    url: './assets/images/besuge_vinyl_picnic_1795669290022.jpg',
    mediaType: 'image',
  },
  {
    label: 'Sunset Walk',
    url: './assets/images/besuge_post_campus_sunset_1795542969513.jpg',
    mediaType: 'image',
  },
  {
    label: 'Studio Coffee',
    url: './assets/images/besuge_post_coffee_studio_1795542969305.jpg',
    mediaType: 'image',
  },
  {
    label: 'Night Festival',
    url: './assets/images/besuge_moment_fest_night_1795542969924.jpg',
    mediaType: 'image',
  },
  {
    label: 'Coastal Road Trip',
    url: './assets/images/besuge_moment_roadtrip_1795542971289.jpg',
    mediaType: 'image',
  },
];

export const SQUAD_COMPANIONS = [
  { uid: 'bot-ananya', name: 'Ananya Rao', username: 'ananya.rao', friendCode: 'AN42' },
  { uid: 'bot-kabir', name: 'Kabir Mehta', username: 'kabir.m', friendCode: 'KB79' },
  { uid: 'bot-maya', name: 'Maya Lin', username: 'maya.lin', friendCode: 'MY15' },
  { uid: 'bot-rohan', name: 'Rohan Verma', username: 'rohan.v', friendCode: 'RV64' },
  { uid: 'bot-sofia', name: 'Sofia Chen', username: 'sofia.chen', friendCode: 'SC88' },
];
