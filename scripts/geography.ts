import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import atlas from "taiwan-atlas/towns-10t.json";
import { townships, type County } from "../src/townships";

type Town = { COUNTYNAME: string; TOWNNAME: string };
const topology = atlas as unknown as Topology<{ towns: GeometryCollection<Town> }>;
const boundaries = new Map(feature(topology, topology.objects.towns).features.map(({ properties, geometry }) =>
  [(properties.COUNTYNAME + properties.TOWNNAME).replaceAll("臺", "台"), geometry]));

export interface Region { county: County; township: string }
export function insideTownship(point: Region & { lat: number; lng: number }) {
  const area = boundaries.get(point.county + point.township);
  return !!area && (area.type === "Polygon" || area.type === "MultiPolygon") &&
    booleanPointInPolygon([point.lng, point.lat], area);
}

export function markerPosition(region: Region, hash: Buffer) {
  const [, lat, lng] = townships[region.county].find(([name]) => name === region.township)!;
  const offset = (i: number) => (hash.readUInt16BE(i) / 65535 - 0.5) * 0.007;
  for (let i = 0; i + 4 <= hash.length; i += 4) {
    const point = { lat: lat + offset(i), lng: lng + offset(i + 2) };
    if (insideTownship({ ...region, ...point })) return point;
  }
  if (insideTownship({ ...region, lat, lng })) return { lat, lng };
  throw new Error(region.county + region.township + " 找不到區界內的座標。");
}
