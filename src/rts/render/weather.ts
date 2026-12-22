// The look of the sky and the light: sun, sky colours, cloud cover and haze. Chosen in the menu
// before the battle; visual only, the simulation does not know the weather.

export type WeatherId = 'storm' | 'fair';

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
};

export function parseWeather(v: string | null | undefined): WeatherId {
  return v === 'fair' ? 'fair' : 'storm';
}

let active: Weather = WEATHERS.storm;

/** Must be set before the scene and the scenery are built. */
export function setWeather(id: WeatherId): void {
  active = WEATHERS[id];
}

export function weather(): Weather {
  return active;
}
