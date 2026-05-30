import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { normalizeSlotStatus } from "@/lib/slotStatus";
import { subscribeToCachedCollection } from "@/lib/firebaseCache";

const SLOT_STATUS_COLLECTION = "slotStatuses";

function toNullableNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) ? parsedValue : null;
}

function resolveStoredType(data = {}) {
  return String(data.type ?? data.propertyType ?? data.property_type ?? "").trim();
}

/**
 * Transform a raw Firestore QuerySnapshot into the slot status map.
 */
function transformSlotSnapshot(snapshot) {
  const nextStatuses = {};

  snapshot.forEach((statusDocument) => {
    const data = statusDocument.data();
    nextStatuses[statusDocument.id] = {
      status: normalizeSlotStatus(data.status),
      lotNum: String(data.lotNum ?? "").trim(),
      floorArea: toNullableNumber(data.floorArea ?? data.lotArea),
      lotArea: toNullableNumber(data.lotArea ?? data.floorArea),
      price: toNullableNumber(data.price),
      blockNum: String(data.blockNum ?? "").trim(),
      phase: String(data.phase ?? "").trim(),
      type: resolveStoredType(data),
      unitKey: String(data.unitKey ?? "").trim(),
      sourceKey: String(data.sourceKey ?? "").trim(),
      propertyId: String(data.propertyId ?? "").trim(),
      updatedBy: data.updatedBy ?? "",
      updatedAt: data.updatedAt ?? null,
    };
  });

  return nextStatuses;
}

export function subscribeToSlotStatuses(onChange, onError) {
  return subscribeToCachedCollection(
    SLOT_STATUS_COLLECTION,
    (statuses) => onChange(statuses),
    onError,
    { snapshotTransformer: transformSlotSnapshot },
  );
}

export async function updateSlotStatus(slot, rawStatus, adminIdentifier) {
  const normalizedStatus = normalizeSlotStatus(rawStatus);
  const slotDocRef = doc(db, SLOT_STATUS_COLLECTION, slot.slotId);
  const resolvedType = String(slot.type ?? "").trim();

  await setDoc(
    slotDocRef,
    {
      status: normalizedStatus,
      lotNum: slot.lotNum,
        floorArea: toNullableNumber(slot.floorArea ?? slot.lotArea),
        lotArea: toNullableNumber(slot.floorArea ?? slot.lotArea),
      price: toNullableNumber(slot.price),
      blockNum: slot.blockNum,
      phase: slot.phase,
      type: resolvedType,
      propertyType: resolvedType,
      property_type: resolvedType,
      unitKey: slot.unitKey,
      sourceKey: slot.sourceKey,
      propertyId: slot.propertyId,
      updatedBy: adminIdentifier ?? "admin",
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function updateSlotDetails(slotId, details, adminIdentifier) {
  const slotDocRef = doc(db, SLOT_STATUS_COLLECTION, slotId);
  const resolvedType = String(details.type ?? "").trim();
  const resolvedUnitKey = String(details.unitKey ?? "").trim();

  await setDoc(
    slotDocRef,
    {
      lotNum: String(details.lotNum ?? "").trim(),
      floorArea: toNullableNumber(details.floorArea ?? details.lotArea),
      lotArea: toNullableNumber(details.floorArea ?? details.lotArea),
      price: toNullableNumber(details.price),
      blockNum: String(details.blockNum ?? "").trim(),
      phase: String(details.phase ?? "").trim(),
      type: resolvedType,
      propertyType: resolvedType,
      property_type: resolvedType,
      unitKey: resolvedUnitKey,
      updatedBy: adminIdentifier ?? "admin",
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}