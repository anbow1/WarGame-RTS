// The look of the sky and the light: sun or moon, sky colours, cloud cover, haze and rain. Chosen in
// the menu before the battle. What the weather does to the fighting is in sim/weatherRules.ts.

import type { WeatherId } from '../sim/weatherRules';

export { parseWeather, type WeatherId } from '../sim/weatherRules';

export interface Weather {
  id: WeatherId;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  envIntensity: number;
  zenith: number;
  horizon: number;
  /** sunlit cloud and cloud base */
  cloudLit: number;
  cloudDark: number;
  /** cloud cover 0..1 and how much of the sun a cloud takes off the ground 0..1 */
  cover: number;
  cloudShadow: number;
  /** size of the cloud features (m) */
  cloudSize: number;
  haze: number;
  /** haze density (1/m): half of the light is lost at about 0.83 / density metres */
  fogDensity: number;
  /** brightness of smoke and dust (they are not lit by the scene's lights) */
  smokeLight: number;
  exposure: number;
  /** wetness of the streets 0..1 */
  wet: number;
  /** direction to the sun or moon; the usual high sun when left out */
  sun?: readonly [number, number, number];
  /** height (m) over which the haze thins out; ground fog hugs the ground */
  fogHeight?: number;
  /** zoomed out beyond this camera distance (m) the haze thins, so the map stays readable */
  fogNear?: number;
  /** falling rain 0..1: drops and wet, darker ground */
  rain?: number;
  /** stars and the light of fires and flares on the ground */
  night?: boolean;
}

export const WEATHERS: Record<WeatherId, Weather> = {
  // dark front overhead, warm sun breaking through and sweeping the fields in patches
  storm: {
    id: 'storm',
    sunColor: 0xffe2b4, sunIntensity: 3.7,
    hemiSky: 0xaebfcc, hemiGround: 0x5a5546, hemiIntensity: 1.25, envIntensity: 0.55,
    zenith: 0x39444d, horizon: 0x76838a,
    cloudLit: 0x66737b, cloudDark: 0x2c343a,
    cover: 0.66, cloudShadow: 0.7, cloudSize: 1500,
    haze: 0.45, fogDensity: 0.00021, smokeLight: 0.8, wet: 1, exposure: 1.06,
  },
  fair: {
    id: 'fair',
    sunColor: 0xfff1dc, sunIntensity: 3.1,
    hemiSky: 0xbcd2ea, hemiGround: 0x55513f, hemiIntensity: 0.9, envIntensity: 0.45,
    zenith: 0x5d86b8, horizon: 0xc9d6df,
    cloudLit: 0xf4f6f8, cloudDark: 0x9aa6b2,
    cover: 0.46, cloudShadow: 0.45, cloudSize: 650,
    haze: 0.15, fogDensity: 0.00011, smokeLight: 1, wet: 0, exposure: 0.95,
  },
  // the sun just over the horizon: long shadows and warm light on the walls and tree tops
  dusk: {
    id: 'dusk',
    sunColor: 0xffb27a, sunIntensity: 3.2,
    hemiSky: 0x9aa6c4, hemiGround: 0x504a42, hemiIntensity: 1.2, envIntensity: 0.5,
    zenith: 0x33466e, horizon: 0xc98f66,
    cloudLit: 0xe39a6c, cloudDark: 0x4c475a,
    cover: 0.5, cloudShadow: 0.35, cloudSize: 800,
    haze: 0.42, fogDensity: 0.00017, smokeLight: 0.78, wet: 0, exposure: 1.05,
    sun: [-0.72, 0.25, 0.62],
  },
  // closed grey sky, no shadows to speak of, everything wet
  rain: {
    id: 'rain',
    sunColor: 0xd0dae2, sunIntensity: 0.95,
    hemiSky: 0xa3b4c2, hemiGround: 0x5a5d57, hemiIntensity: 2.1, envIntensity: 0.8,
    zenith: 0x4a545b, horizon: 0x7d888e,
    cloudLit: 0x6c777d, cloudDark: 0x434c52,
    cover: 0.95, cloudShadow: 0.2, cloudSize: 1300,
    haze: 0.6, fogDensity: 0.0006, smokeLight: 0.72, wet: 1, exposure: 1.05, rain: 1,
  },
  fog: {
    id: 'fog',
    sunColor: 0xf3eee2, sunIntensity: 1.35,
    hemiSky: 0xc9d0d4, hemiGround: 0x6b6a60, hemiIntensity: 1.7, envIntensity: 0.6,
    zenith: 0x9aa4a9, horizon: 0xb9c0c2,
    cloudLit: 0xc4cacc, cloudDark: 0xa3abae,
    cover: 0.6, cloudShadow: 0.1, cloudSize: 900,
    haze: 0.8, fogDensity: 0.0034, fogHeight: 160, fogNear: 500, smokeLight: 0.86, wet: 0.4, exposure: 1.0,
  },
  // moonlight: blue and dim, but bright enough to command by; fires and flares light the ground
  night: {
    id: 'night',
    sunColor: 0xa9c0ee, sunIntensity: 1.15,
    hemiSky: 0x5f7ab8, hemiGround: 0x333a4c, hemiIntensity: 1.25, envIntensity: 0.5,
    zenith: 0x070c1a, horizon: 0x22344f,
    cloudLit: 0x2c3d5c, cloudDark: 0x0f1624,
    cover: 0.42, cloudShadow: 0.35, cloudSize: 900,
    haze: 0.2, fogDensity: 0.00016, smokeLight: 0.32, wet: 0, exposure: 1.2, night: true,
  },
};

let active: Weather = WEATHERS.storm;

/** Must be set before the scene and the scenery are built. */
export function setWeather(id: WeatherId): void {
  active = WEATHERS[id];
}

export function weather(): Weather {
  return active;
}
