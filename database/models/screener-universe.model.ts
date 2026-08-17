import { Schema, model, models, type Document, type Model } from "mongoose";

/** One stock in the live market universe, gated by market cap. */
export interface ScreenerUniverseDoc extends Document {
  symbol: string; // UPPERCASE
  name: string;
  marketCap: number;
  price: number;
  updatedAt: Date;
}

/** Plain shape returned to callers. */
export interface ScreenerUniverseData {
  symbol: string;
  name: string;
  marketCap: number;
  price: number;
  updatedAt: Date;
}

const ScreenerUniverseSchema = new Schema<ScreenerUniverseDoc>(
  {
    symbol: { type: String, required: true, unique: true, uppercase: true },
    name: { type: String, required: true },
    marketCap: { type: Number, required: true },
    price: { type: Number, required: true },
    updatedAt: { type: Date, required: true, index: true },
  },
  { timestamps: false },
);

export const ScreenerUniverse: Model<ScreenerUniverseDoc> =
  (models?.ScreenerUniverse as Model<ScreenerUniverseDoc>) ||
  model<ScreenerUniverseDoc>("ScreenerUniverse", ScreenerUniverseSchema);

/** Rolling progress through the full US listing (quote sweep). */
export interface UniverseCursorDoc extends Document {
  key: string; // "us-symbols"
  index: number;
  total: number;
  updatedAt: Date;
}

const UniverseCursorSchema = new Schema<UniverseCursorDoc>(
  {
    key: { type: String, required: true, unique: true },
    index: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true, default: 0 },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: false },
);

export const UniverseCursor: Model<UniverseCursorDoc> =
  (models?.UniverseCursor as Model<UniverseCursorDoc>) ||
  model<UniverseCursorDoc>("UniverseCursor", UniverseCursorSchema);
