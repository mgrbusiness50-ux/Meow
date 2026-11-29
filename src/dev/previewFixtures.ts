import { resolveLocationCoordinates, resolveLocationLineage } from '../data/egyptLocations.ts';
import type {
  AppNotification,
  BlockedUser,
  ContactRequest,
  Conversation,
  HealthRecordItem,
  Pet,
  ReportRecord,
  UserProfile,
} from '../types.ts';
import { SAFE_FALLBACK_AVATAR_SVG, SAFE_FALLBACK_PET_SVG } from '../utils/sanitize.ts';

export interface PreviewWorkspaceFixtures {
  user: UserProfile;
  userPets: Pet[];
  userGroupAdoptionListing: Pet | null;
  matingPets: Pet[];
  adoptionPets: Pet[];
  savedPetIds: string[];
  contactRequests: ContactRequest[];
  conversations: Conversation[];
  notifications: AppNotification[];
  healthRecords: HealthRecordItem[];
  blockedUsers: BlockedUser[];
  reports: ReportRecord[];
}

function makePreviewLocation(
  governorate: string,
  city: string,
  area: string
): {
  governorate: string;
  markaz?: string;
  city: string;
  village?: string;
  area: string;
  governorateId?: string;
  markazId?: string;
  cityId?: string;
  villageId?: string;
  locationId?: string;
  lat: number;
  lng: number;
} {
  const lineage = resolveLocationLineage({ governorate, city });
  const coords = lineage.deepest
    ? { lat: lineage.deepest.lat, lng: lineage.deepest.lng }
    : resolveLocationCoordinates({ governorate, city }) || { lat: 29.96, lng: 31.258 };

  return {
    governorate: lineage.governorate?.name || governorate,
    markaz: lineage.markaz?.name,
    city: lineage.city?.name || city,
    village: lineage.village?.name,
    area: area || lineage.city?.name || city,
    governorateId: lineage.governorate?.id,
    markazId: lineage.markaz?.id,
    cityId: lineage.city?.id,
    villageId: lineage.village?.id,
    locationId: lineage.deepest?.id,
    lat: coords.lat,
    lng: coords.lng,
  };
}

// Self-contained tiny colored PNG swatches (guaranteed safe under sanitizeImageSrc & zero external network)
const PREVIEW_CAT_GINGER_IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR42mP8z4AEGKEkAB54B/6V2G3lAAAAAElFTkSuQmCC';
const PREVIEW_CAT_CREAM_IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR42mP8f54BDTBCJQB87An57f1/qQAAAABJRU5ErkJggg==';
const PREVIEW_DOG_GOLD_IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR42mP8vw8DGKESAAgFBQHzxP0RAAAAAElFTkSuQmCC';

export function createPreviewWorkspaceFixtures(): PreviewWorkspaceFixtures {
  const maadiLoc = makePreviewLocation('القاهرة', 'المعادي', 'دجلة المعادي');
  const nasrLoc = makePreviewLocation('القاهرة', 'مدينة نصر', 'مدينة نصر');
  const zamalekLoc = makePreviewLocation('القاهرة', 'الزمالك', 'الزمالك');
  const dokkiLoc = makePreviewLocation('الجيزة', 'الدقي', 'الدقي');
  const octoberLoc = makePreviewLocation('الجيزة', 'مدينة 6 أكتوبر', '6 أكتوبر');
  const alexLoc = makePreviewLocation('الإسكندرية', 'سموحة', 'سموحة');

  const userId = 'preview-user-local-001';
  const user: UserProfile = {
    id: userId,
    name: 'حساب مراجعة (تجريبي)',
    avatar: '/assets/meow-logo.png',
    email: 'preview@meow.local',
    phone: '01099887766',
    gender: 'male',
    city: maadiLoc.city,
    governorate: maadiLoc.governorate,
    markaz: maadiLoc.markaz,
    village: maadiLoc.village,
    governorateId: maadiLoc.governorateId,
    markazId: maadiLoc.markazId,
    cityId: maadiLoc.cityId,
    villageId: maadiLoc.villageId,
    locationId: maadiLoc.locationId,
    lat: maadiLoc.lat,
    lng: maadiLoc.lng,
    privacyMode: 'public',
    showPhoneOnlyAfterApproval: true,
    showPhoneInProfile: true,
    notificationsEnabled: true,
  };

  const myMatingCat: Pet = {
    id: 'preview-pet-own-1',
    name: 'فلفل',
    species: 'cat',
    breed: 'شيرازي (Persian)',
    ageYears: 2,
    ageMonths: 3,
    color: 'أبيض وكريمي',
    gender: 'male',
    photos: [SAFE_FALLBACK_PET_SVG, PREVIEW_CAT_CREAM_IMG],
    ...maadiLoc,
    distanceKm: 0,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ', 'ودود', 'يحب اللعب'],
    healthNotes: 'مطعم بالكامل ومعه دفتر تطعيمات محدث.',
    status: 'mating',
    ownerId: user.id,
    ownerName: user.name,
    ownerAvatar: user.avatar,
    ownerPhone: user.phone,
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-20',
  };

  const myAdoptionDog: Pet = {
    id: 'preview-pet-own-2',
    name: 'كوكي',
    species: 'dog',
    breed: 'جولدن ريتريفر (Golden Retriever)',
    ageYears: 1,
    ageMonths: 2,
    color: 'ذهبي',
    gender: 'female',
    photos: [PREVIEW_DOG_GOLD_IMG, SAFE_FALLBACK_PET_SVG],
    ...maadiLoc,
    distanceKm: 0,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['اجتماعي', 'ذكي', 'متعود على المنزل'],
    healthNotes: 'حالة ممتازة، تبحث عن أسرة محبة ومستقرة.',
    status: 'adoption',
    adoptionType: 'individual',
    adoptionReason: 'السفر للدراسة بالخارج.',
    ownerId: user.id,
    ownerName: user.name,
    ownerAvatar: user.avatar,
    ownerPhone: user.phone,
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-22',
  };

  const matingCat1: Pet = {
    id: 'preview-pet-mating-1',
    name: 'لوزة',
    species: 'cat',
    breed: 'شيرازي (Persian)',
    ageYears: 2,
    ageMonths: 0,
    color: 'أبيض',
    gender: 'female',
    photos: [SAFE_FALLBACK_PET_SVG, PREVIEW_CAT_CREAM_IMG],
    ...nasrLoc,
    distanceKm: 12,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ', 'أليف', 'نظيف'],
    healthNotes: 'كشف دوري حديث وتغذية صحية ممتازة.',
    status: 'mating',
    ownerId: 'preview-owner-nour',
    ownerName: 'نور الدين أحمد',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPhone: '01011223344',
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-28',
  };

  const matingCat2: Pet = {
    id: 'preview-pet-mating-2',
    name: 'شيري',
    species: 'cat',
    breed: 'سيامي (Siamese)',
    ageYears: 1,
    ageMonths: 8,
    color: 'بيج وبني',
    gender: 'female',
    photos: [PREVIEW_CAT_GINGER_IMG, SAFE_FALLBACK_PET_SVG],
    ...dokkiLoc,
    distanceKm: 9,
    healthStatus: 'جيدة جدًا',
    vaccinationStatus: 'partially_vaccinated',
    personality: ['نشيط', 'مرح', 'يحب الأطفال'],
    healthNotes: 'أخذت الجرعة الأولى والثانية وتنتظر الجرعة المنشطة.',
    status: 'mating',
    ownerId: 'preview-owner-mariam',
    ownerName: 'مريم عادل',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPrivacy: 'private',
    ownerShowPhone: false,
    createdAt: '2026-11-27',
  };

  const matingDog1: Pet = {
    id: 'preview-pet-mating-3',
    name: 'بيلا',
    species: 'dog',
    breed: 'جولدن ريتريفر (Golden Retriever)',
    ageYears: 2,
    ageMonths: 6,
    color: 'ذهبي فاتح',
    gender: 'female',
    photos: [PREVIEW_DOG_GOLD_IMG, SAFE_FALLBACK_PET_SVG],
    ...zamalekLoc,
    distanceKm: 11,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['ودود', 'ذكي', 'هادئ'],
    healthNotes: 'فحص طبي كامل وتطعيمات ثمانية وسعار.',
    status: 'mating',
    ownerId: 'preview-owner-youssef',
    ownerName: 'يوسف كريم',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPhone: '01233445566',
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-26',
  };

  const matingDog2: Pet = {
    id: 'preview-pet-mating-4',
    name: 'ريكس',
    species: 'dog',
    breed: 'جيرمن شيبرد (German Shepherd)',
    ageYears: 3,
    ageMonths: 0,
    color: 'أسود وبني',
    gender: 'male',
    photos: [SAFE_FALLBACK_PET_SVG, PREVIEW_DOG_GOLD_IMG],
    ...alexLoc,
    distanceKm: 185,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['ذكي', 'نشيط', 'مطاع'],
    healthNotes: 'سلالة نقية ومطعم بالكامل.',
    status: 'mating',
    ownerId: 'preview-owner-tarek',
    ownerName: 'طارق منصور',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPrivacy: 'private',
    ownerShowPhone: false,
    createdAt: '2026-11-25',
  };

  const adoptionCat1: Pet = {
    id: 'preview-pet-adopt-1',
    name: 'مشمش',
    species: 'cat',
    breed: 'بلدي مصري (Egyptian Mau / Baladi)',
    ageYears: 0,
    ageMonths: 7,
    color: 'برتقالي وأبيض',
    gender: 'male',
    photos: [PREVIEW_CAT_GINGER_IMG, SAFE_FALLBACK_PET_SVG],
    ...maadiLoc,
    distanceKm: 3,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['حنين', 'متعود على الليتر بوكس', 'هادئ'],
    healthNotes: 'خالي من الطفيليات ومطعم.',
    status: 'adoption',
    adoptionType: 'individual',
    adoptionReason: 'لظروف الانتقال إلى مسكن لا يسمح بالحيوانات.',
    ownerId: 'preview-owner-hana',
    ownerName: 'هنا خالد',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPhone: '01122334455',
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-28',
  };

  const adoptionDog1: Pet = {
    id: 'preview-pet-adopt-2',
    name: 'أوسكار',
    species: 'dog',
    breed: 'هاسكي سيبيري (Siberian Husky)',
    ageYears: 0,
    ageMonths: 9,
    color: 'رمادي وأبيض',
    gender: 'male',
    photos: [SAFE_FALLBACK_PET_SVG, PREVIEW_DOG_GOLD_IMG],
    ...octoberLoc,
    distanceKm: 28,
    healthStatus: 'جيدة جدًا',
    vaccinationStatus: 'partially_vaccinated',
    personality: ['نشيط', 'يحب اللعب', 'اجتماعي'],
    healthNotes: 'يحتاج إلى مساحة حركة وجري يومية.',
    status: 'adoption',
    adoptionType: 'individual',
    adoptionReason: 'عدم توفر مساحة كافية في الشقة الحالية.',
    ownerId: 'preview-owner-salma',
    ownerName: 'سلمى حسام',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPrivacy: 'private',
    ownerShowPhone: false,
    createdAt: '2026-11-27',
  };

  const adoptionGroup1: Pet = {
    id: 'preview-pet-adopt-group-1',
    name: 'قطط المعادي التوأم (بندق وتوتة)',
    species: 'cat',
    breed: 'سكوتش فولد (Scottish Fold)',
    ageYears: 0,
    ageMonths: 5,
    color: 'رمادي وكريمي',
    gender: 'female',
    photos: [SAFE_FALLBACK_PET_SVG, PREVIEW_CAT_CREAM_IMG, PREVIEW_CAT_GINGER_IMG],
    ...nasrLoc,
    distanceKm: 13,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['أليف', 'يحب اللعب', 'متعلقان ببعضهما'],
    healthNotes: 'أخوان مرتبطان ببعضهما وتم فحصهما معًا.',
    status: 'adoption',
    adoptionType: 'group',
    groupCount: 2,
    mustAdoptTogether: true,
    adoptionReason: 'نرغب في تبنيهما معًا لارتباطهما الشديد.',
    groupPetIds: ['preview-group-member-1', 'preview-group-member-2'],
    groupMembers: [
      {
        petId: 'preview-group-member-1',
        name: 'بندق',
        species: 'cat',
        breed: 'سكوتش فولد (Scottish Fold)',
        ageYears: 0,
        ageMonths: 5,
        color: 'رمادي',
        gender: 'male',
        vaccinationStatus: 'fully_vaccinated',
        personality: ['مرح', 'فضولي', 'حنون'],
        healthNotes: 'مطعم بالكامل.',
        individualPhotos: [SAFE_FALLBACK_PET_SVG],
      },
      {
        petId: 'preview-group-member-2',
        name: 'توتة',
        species: 'cat',
        breed: 'سكوتش فولد (Scottish Fold)',
        ageYears: 0,
        ageMonths: 5,
        color: 'كريمي',
        gender: 'female',
        vaccinationStatus: 'fully_vaccinated',
        personality: ['هادئة', 'نظيفة', 'لطيفة'],
        healthNotes: 'مطعمة بالكامل.',
        individualPhotos: [PREVIEW_CAT_CREAM_IMG],
      },
    ],
    sharedGroupPhotos: [PREVIEW_CAT_GINGER_IMG],
    photoEntries: [
      {
        url: SAFE_FALLBACK_PET_SVG,
        kind: 'individual',
        petId: 'preview-group-member-1',
        petName: 'بندق',
        label: 'صورة بندق',
      },
      {
        url: PREVIEW_CAT_CREAM_IMG,
        kind: 'individual',
        petId: 'preview-group-member-2',
        petName: 'توتة',
        label: 'صورة توتة',
      },
      {
        url: PREVIEW_CAT_GINGER_IMG,
        kind: 'collective',
        label: 'صورة مشتركة للتوأم',
      },
    ],
    ownerId: 'preview-owner-layla',
    ownerName: 'ليلى شريف',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPhone: '01555667788',
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-29',
  };

  const sarahCat: Pet = {
    id: 'preview-pet-incoming-sarah',
    name: 'مياو',
    species: 'cat',
    breed: 'شيرازي (Persian)',
    ageYears: 1,
    ageMonths: 10,
    color: 'أبيض',
    gender: 'female',
    photos: [PREVIEW_CAT_CREAM_IMG],
    ...maadiLoc,
    distanceKm: 2,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ', 'أليف'],
    healthNotes: 'مطعمة وتغذية سليمة.',
    status: 'mating',
    ownerId: 'preview-owner-sarah',
    ownerName: 'سارة محمود',
    ownerAvatar: SAFE_FALLBACK_AVATAR_SVG,
    ownerPhone: '01044556677',
    ownerPrivacy: 'public',
    ownerShowPhone: true,
    createdAt: '2026-11-28',
  };

  const incomingMatingReq: ContactRequest = {
    id: 'preview-req-in-1',
    senderId: 'preview-owner-sarah',
    senderName: 'سارة محمود',
    senderAvatar: SAFE_FALLBACK_AVATAR_SVG,
    senderPetId: sarahCat.id,
    senderPetName: sarahCat.name,
    senderPet: sarahCat,
    senderPhone: sarahCat.ownerPhone,
    senderShowPhone: true,
    receiverOwnerId: user.id,
    receiverPetId: myMatingCat.id,
    receiverPetName: myMatingCat.name,
    receiverPet: myMatingCat,
    message: 'السلام عليكم، قطتي مياو شيرازي مطعمة بالكامل وأود التنسيق للتزاوج مع فلفل.',
    type: 'mating',
    status: 'pending',
    isWithdrawn: false,
    timestamp: 'منذ 15 دقيقة',
  };

  const incomingAdoptionReq: ContactRequest = {
    id: 'preview-req-in-2',
    senderId: 'preview-owner-omar',
    senderName: 'عمر طارق',
    senderAvatar: SAFE_FALLBACK_AVATAR_SVG,
    receiverOwnerId: user.id,
    receiverPetId: myAdoptionDog.id,
    receiverPetName: myAdoptionDog.name,
    receiverPet: myAdoptionDog,
    message: 'أهلاً بك، لدي حديقة منزلية وخبرة في تربية الكلاب وأرغب في تبني كوكي.',
    type: 'adoption',
    status: 'pending',
    isWithdrawn: false,
    timestamp: 'منذ ساعة',
  };

  const outgoingMatingReq: ContactRequest = {
    id: 'preview-req-out-1',
    senderId: user.id,
    senderName: user.name,
    senderAvatar: user.avatar,
    senderPetId: myMatingCat.id,
    senderPetName: myMatingCat.name,
    senderPet: myMatingCat,
    senderPhone: user.phone,
    senderShowPhone: true,
    receiverOwnerId: matingCat2.ownerId,
    receiverPetId: matingCat2.id,
    receiverPetName: matingCat2.name,
    receiverPet: matingCat2,
    message: 'مرحباً، فلفل متاح للتزاوج هذا الأسبوع إذا كان يناسبكم.',
    type: 'mating',
    status: 'pending',
    isWithdrawn: false,
    timestamp: 'أمس',
  };

  const acceptedMatingReq: ContactRequest = {
    id: 'preview-req-acc-1',
    senderId: user.id,
    senderName: user.name,
    senderAvatar: user.avatar,
    senderPetId: myMatingCat.id,
    senderPetName: myMatingCat.name,
    senderPet: myMatingCat,
    receiverOwnerId: matingCat1.ownerId,
    receiverPetId: matingCat1.id,
    receiverPetName: matingCat1.name,
    receiverPet: matingCat1,
    message: 'أهلاً نور، فلفل متوافق تمامًا مع لوزة للتزاوج في المعادي.',
    type: 'mating',
    status: 'accepted',
    celebrated: true,
    isWithdrawn: false,
    timestamp: 'أمس',
  };

  const acceptedAdoptionReq: ContactRequest = {
    id: 'preview-req-acc-2',
    senderId: user.id,
    senderName: user.name,
    senderAvatar: user.avatar,
    receiverOwnerId: adoptionCat1.ownerId,
    receiverPetId: adoptionCat1.id,
    receiverPetName: adoptionCat1.name,
    receiverPet: adoptionCat1,
    message: 'مرحباً هنا، أرغب في الاستفسار عن تبني مشمش.',
    type: 'adoption',
    status: 'accepted',
    isWithdrawn: false,
    timestamp: 'منذ يومين',
  };

  const now = Date.now();

  const matingConv: Conversation = {
    id: 'preview-conv-1',
    requestId: acceptedMatingReq.id,
    otherUserId: matingCat1.ownerId,
    otherUserName: matingCat1.ownerName,
    otherUserAvatar: matingCat1.ownerAvatar,
    otherUserPhone: matingCat1.ownerPhone,
    otherUserShowPhone: true,
    petId: matingCat1.id,
    petName: matingCat1.name,
    petPhoto: SAFE_FALLBACK_PET_SVG,
    petType: 'mating',
    lastMessage: 'ممتاز، نقدر نتقابل بكرة الساعة 5 مساءً في العيادة للفحص.',
    lastMessageTime: 'منذ 5 دقائق',
    unreadCount: 1,
    ownerPrivacy: 'public',
    isPinned: false,
    updatedAt: now - 5 * 60 * 1000,
    petLocation: 'مدينة نصر، القاهرة',
    messages: [
      {
        id: 'preview-msg-1',
        conversationId: 'preview-conv-1',
        senderId: 'system',
        senderName: 'Meow',
        text: 'تمت الموافقة على طلب التزاوج بين فلفل ولوزة 🐾 تقدروا تنسقوا بأمان هنا.',
        type: 'text',
        timestamp: '10:15 ص',
        createdAtMs: now - 30 * 60 * 1000,
        isFromUser: false,
      },
      {
        id: 'preview-msg-2',
        conversationId: 'preview-conv-1',
        senderId: user.id,
        senderName: user.name,
        text: 'أهلاً بك يا أستاذ نور، مبسوط جداً بالتوافق بين فلفل ولوزة.',
        type: 'text',
        timestamp: '10:18 ص',
        createdAtMs: now - 20 * 60 * 1000,
        isFromUser: true,
        status: 'read',
        localStatus: 'sent',
      },
      {
        id: 'preview-msg-3',
        conversationId: 'preview-conv-1',
        senderId: matingCat1.ownerId,
        senderName: matingCat1.ownerName,
        text: 'ممتاز، نقدر نتقابل بكرة الساعة 5 مساءً في العيادة للفحص.',
        type: 'text',
        timestamp: '10:25 ص',
        createdAtMs: now - 5 * 60 * 1000,
        isFromUser: false,
        status: 'delivered',
        localStatus: 'sent',
      },
    ],
  };

  const adoptionConv: Conversation = {
    id: 'preview-conv-2',
    requestId: acceptedAdoptionReq.id,
    otherUserId: adoptionCat1.ownerId,
    otherUserName: adoptionCat1.ownerName,
    otherUserAvatar: adoptionCat1.ownerAvatar,
    otherUserPhone: adoptionCat1.ownerPhone,
    otherUserShowPhone: true,
    petId: adoptionCat1.id,
    petName: adoptionCat1.name,
    petPhoto: PREVIEW_CAT_GINGER_IMG,
    petType: 'adoption',
    lastMessage: 'مشمش متعود على الدراي فود والرمل، وتقدر تشوفه في أي وقت يناسبك.',
    lastMessageTime: 'أمس',
    unreadCount: 0,
    ownerPrivacy: 'public',
    isPinned: true,
    pinnedAt: now - 60 * 60 * 1000,
    updatedAt: now - 24 * 60 * 60 * 1000,
    adoptionType: 'individual',
    adoptionReason: adoptionCat1.adoptionReason,
    petLocation: 'دجلة المعادي، القاهرة',
    messages: [
      {
        id: 'preview-msg-4',
        conversationId: 'preview-conv-2',
        senderId: 'system',
        senderName: 'Meow',
        text: 'اتوافق على طلب التواصل بخصوص تبني مشمش 🏠.',
        type: 'text',
        timestamp: 'أمس',
        createdAtMs: now - 26 * 60 * 60 * 1000,
        isFromUser: false,
      },
      {
        id: 'preview-msg-5',
        conversationId: 'preview-conv-2',
        senderId: adoptionCat1.ownerId,
        senderName: adoptionCat1.ownerName,
        text: 'مشمش متعود على الدراي فود والرمل، وتقدر تشوفه في أي وقت يناسبك.',
        type: 'text',
        timestamp: 'أمس',
        createdAtMs: now - 24 * 60 * 60 * 1000,
        isFromUser: false,
        status: 'read',
        localStatus: 'sent',
      },
    ],
  };

  const notifications: AppNotification[] = [
    {
      id: 'preview-notif-1',
      type: 'contact_request',
      title: 'طلب تزاوج جديد لـ فلفل 🐾',
      body: 'سارة محمود أرسلت طلباً لتزاوج مياو مع فلفل في المعادي.',
      read: false,
      targetTab: 'chat',
      targetSubTab: 'requests',
      targetRequestId: incomingMatingReq.id,
      targetPetId: myMatingCat.id,
      createdAt: new Date(now - 15 * 60 * 1000).toISOString(),
      timestampLabel: 'منذ 15 دقيقة',
    },
    {
      id: 'preview-notif-2',
      type: 'new_message',
      title: 'رسالة جديدة من نور الدين أحمد',
      body: 'ممتاز، نقدر نتقابل بكرة الساعة 5 مساءً في العيادة للفحص.',
      read: false,
      targetTab: 'chat',
      targetSubTab: 'chats',
      targetConversationId: matingConv.id,
      targetPetId: matingCat1.id,
      createdAt: new Date(now - 5 * 60 * 1000).toISOString(),
      timestampLabel: 'منذ 5 دقائق',
    },
    {
      id: 'preview-notif-3',
      type: 'mating_approved',
      title: 'تمت الموافقة على التزاوج 🎉',
      body: 'تمت الموافقة على طلب التزاوج مع نور الدين أحمد بخصوص «لوزة».',
      read: true,
      celebrated: true,
      targetTab: 'chat',
      targetSubTab: 'chats',
      targetConversationId: matingConv.id,
      targetRequestId: acceptedMatingReq.id,
      targetPetId: matingCat1.id,
      createdAt: new Date(now - 30 * 60 * 1000).toISOString(),
      timestampLabel: 'أمس',
    },
  ];

  const healthRecords: HealthRecordItem[] = [
    {
      id: 'preview-health-1',
      petId: myMatingCat.id,
      title: 'تطعيم ثلاثي القطط السنوي',
      type: 'vaccine',
      date: '2026-10-05',
      nextDueDate: '2027-10-05',
      clinicName: 'عيادة بتس كير - المعادي',
      notes: 'تم التطعيم ولا توجد أي أعراض جانبية.',
      completed: true,
    },
    {
      id: 'preview-health-2',
      petId: myAdoptionDog.id,
      title: 'جرعة وقاية من الديدان والحشرات',
      type: 'deworming',
      date: '2026-11-10',
      nextDueDate: '2027-02-10',
      clinicName: 'مستشفى الرحمة البيطري',
      notes: 'قرص وقائي كل 3 أشهر.',
      completed: true,
    },
  ];

  const blockedUsers: BlockedUser[] = [
    {
      userId: 'preview-blocked-user-1',
      userName: 'حساب مزعج (نموذج معاينة)',
      userAvatar: SAFE_FALLBACK_AVATAR_SVG,
      petName: 'حساب تجريبي',
      blockedAt: '2026-11-18',
    },
  ];

  const reports: ReportRecord[] = [
    {
      id: 'preview-report-1',
      targetUserId: 'preview-blocked-user-1',
      targetUserName: 'حساب مزعج (نموذج معاينة)',
      targetType: 'pet',
      reason: 'spam_or_harassment',
      reasonLabel: 'إزعاج أو رسائل متكررة',
      details: 'نموذج بلاغ تجريبي لمعاينة حالة المراجعة.',
      status: 'pending_review',
      createdAt: '2026-11-18T12:00:00.000Z',
    },
  ];

  return {
    user,
    userPets: [myMatingCat, myAdoptionDog],
    userGroupAdoptionListing: null,
    matingPets: [matingCat1, matingCat2, matingDog1, matingDog2],
    adoptionPets: [adoptionCat1, adoptionDog1, adoptionGroup1],
    savedPetIds: [matingCat1.id, adoptionGroup1.id],
    contactRequests: [
      incomingMatingReq,
      incomingAdoptionReq,
      outgoingMatingReq,
      acceptedMatingReq,
      acceptedAdoptionReq,
    ],
    conversations: [matingConv, adoptionConv],
    notifications,
    healthRecords,
    blockedUsers,
    reports,
  };
}
