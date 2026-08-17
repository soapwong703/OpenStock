import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;

// Prefer IPv4 for Atlas SRV lookups; avoids some resolver ECONNREFUSED cases.
// NOTE: deliberately NOT overriding dns.setServers — pinning Google DNS
// process-wide breaks on networks where 8.8.8.8 is unreachable and affects
// every outbound request the server makes (market data, AI, TradingView).
import dns from 'dns';
try {
    if (dns.setDefaultResultOrder) {
        dns.setDefaultResultOrder('ipv4first');
    }
} catch (e) {
    console.error('Failed to set DNS result order:', e);
}

/** Strip credentials from a MongoDB URI before it ever reaches logs. */
function sanitizeMongoUri(uri: string): string {
    try {
        return uri.replace(/\/\/([^@/]+)@/, '//***@');
    } catch {
        return '<mongodb-uri>';
    }
}

declare global {
    var mongooseCache: {
        conn: typeof mongoose | null;
        promise: Promise<typeof mongoose> | null;
    }
}

let cached = global.mongooseCache;

if (!cached) {
    cached = global.mongooseCache = { conn: null, promise: null };
}

export const connectToDatabase = async () => {
    if (!MONGODB_URI) {
        throw new Error("MongoDB URI is missing");
    }

    if (cached.conn) return cached.conn;

    if (!cached.promise) {
        cached.promise = mongoose.connect(MONGODB_URI, { bufferCommands: false, family: 4 });
    }

    try {
        cached.conn = await cached.promise;
    }
    catch (err) {
        cached.promise = null;
        throw err;
    }

    console.log(`MongoDB Connected ${sanitizeMongoUri(MONGODB_URI)} in ${process.env.NODE_ENV}`);
    return cached.conn;
};
