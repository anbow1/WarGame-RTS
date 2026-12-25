// Żelazna Kurtyna's service worker, written into dist/sw.js by the build (tools/pwa/plugin.ts), which fills in
// every file of the game and a revision of each. It keeps the whole game on the device for offline play.
// A new version installs into a cache of its own: files whose revision has not changed are copied over
// from the old cache, only the changed ones are downloaded. It takes over when every window of the old
// version is closed (the next start of the game), or at once when the page asks ('take-over').

const VERSION = '66fa64921687';
const FILES = {"assets/basis_transcoder-VXdx5NbI.wasm":"cdc7dfe89378","assets/basis_transcoder-o4Hde_L7.js":"25247a30572a","assets/index-BR6hY6JG.js":"e192286fdb4d","assets/index-tXyeq5u9.css":"ec6909548eb4","basis/basis_transcoder.js":"25247a30572a","basis/basis_transcoder.wasm":"cdc7dfe89378","icons/apple-touch-icon.png":"2aa3f908fdbf","icons/icon-192.png":"ebe77fc4e51d","icons/icon-512.png":"cd194ddc39fa","index.html":"e3a8bbd5e984","manifest.webmanifest":"a19a33c328bc","models/rts/CREDITS.md":"65c6032ba6c1","models/rts/README.md":"21546313c3eb","models/rts/aa_narew.glb":"c91f22a2efd4","models/rts/aa_narew.json":"d4111022fcc9","models/rts/aa_pancyr.glb":"fdd6411b918a","models/rts/aa_pancyr.json":"1136e195c958","models/rts/aa_poprad.glb":"7657ccf46bbb","models/rts/aa_poprad.json":"75d914f66400","models/rts/apc_rosomak.glb":"dae21391e6b4","models/rts/apc_rosomak.json":"73c17cb9bd5e","models/rts/apc_stryker.glb":"9e54d7d14ff0","models/rts/apc_stryker.json":"d2d2c79418e0","models/rts/art_chosta.glb":"98f8d768536d","models/rts/art_chosta.json":"a8f198266c2a","models/rts/art_krab.glb":"416ac918731a","models/rts/art_krab.json":"2cfe6203a33b","models/rts/art_msta.glb":"5911d044e232","models/rts/art_msta.json":"1c62b1b38b32","models/rts/art_paladin.glb":"fdeea4b6ff5b","models/rts/art_paladin.json":"f35af8d32bd6","models/rts/bridge.glb":"c1d8ea357c60","models/rts/bridge.json":"d24a35321993","models/rts/buildings/CREDITS.md":"70f74858f847","models/rts/buildings/brown.glb":"9ac54a2b012d","models/rts/buildings/brown.json":"2ceaa08ddc30","models/rts/buildings/church_pl.glb":"7948c2757af6","models/rts/buildings/down.glb":"f6d80659316a","models/rts/buildings/down.json":"4be3a68c946e","models/rts/buildings/looks.json":"ce2539f1cd48","models/rts/buildings/pl_set.glb":"107faa74e733","models/rts/buildings/pl_set.json":"8a77f23911ee","models/rts/buildings/rural.glb":"495816cacd9e","models/rts/buildings/rural.json":"eae2db1c3e9b","models/rts/cargo_truck.glb":"a966ea3a64fe","models/rts/cargo_truck.json":"0f4eb6990ba3","models/rts/cars/compact.glb":"1eb773e228cc","models/rts/cars/hatchback.glb":"bb2c0bf054ea","models/rts/cars/minivan.glb":"43612d835efd","models/rts/cars/offroad.glb":"5ba03c7c99bf","models/rts/cars/pickup.glb":"8b3a587e9282","models/rts/cars/sedan.glb":"470ce4a0534c","models/rts/cars/suv.glb":"edf74dde3169","models/rts/cars/wagon.glb":"5c4557a4830c","models/rts/depot_ammo.glb":"faa88c593dd2","models/rts/depot_ammo.json":"e964e0e917e8","models/rts/depot_fuel.glb":"6e79b98b9507","models/rts/depot_fuel.json":"3dcf986c808b","models/rts/drone_fpv.glb":"765f3f10c380","models/rts/drone_fpv.json":"22d42c4d9e0e","models/rts/drone_lancet.glb":"84284cc28ab3","models/rts/drone_lancet.json":"45496cc074d0","models/rts/drone_orlan.glb":"c50358b31415","models/rts/drone_orlan.json":"2726a22f8e6e","models/rts/ew_hmmwv.glb":"e19d609b0ea9","models/rts/ew_hmmwv.json":"77606db3da1a","models/rts/ew_mtlb.glb":"487eb352c9c7","models/rts/ew_mtlb.json":"a0bf6951f289","models/rts/farm/bale.glb":"343ec6b3b275","models/rts/farm/fence_concrete.glb":"7e3f796891a9","models/rts/farm/fence_picket.glb":"06ba48a6941b","models/rts/farm/fence_rail.glb":"cb61b06505e9","models/rts/farm/tractor_blue.glb":"b12fb5e3853e","models/rts/farm/tractor_red.glb":"74beebe17699","models/rts/field/mine.glb":"287204d06db1","models/rts/field/sandbag.glb":"cf72c03aef23","models/rts/heli_bulat.glb":"e8e083f3932a","models/rts/heli_bulat.json":"154cf2faafdf","models/rts/heli_hind.glb":"8fd9031e7135","models/rts/heli_warden.glb":"0cc965139e0e","models/rts/heli_warden.json":"3a363234c2e3","models/rts/ifv_bmp3.glb":"9640c4c27bea","models/rts/ifv_bmp3.json":"c31ad221aee7","models/rts/ifv_borsuk.glb":"044d0c2d138b","models/rts/ifv_borsuk.json":"ca110b1255ae","models/rts/ifv_east.glb":"8d4152366c60","models/rts/ifv_east.json":"6126377aab9c","models/rts/ifv_west.glb":"5ab60b8393ea","models/rts/ifv_west.json":"c3dda0aec662","models/rts/inf_pl.glb":"3bd6dae0cef2","models/rts/inf_ru.glb":"d4b37d945444","models/rts/inf_us.glb":"526539f4d584","models/rts/jet_f35.glb":"ff90a2bfe125","models/rts/jet_frogfoot.glb":"a0ba94ae929b","models/rts/jet_frogfoot.json":"18202977bf52","models/rts/jet_viper.glb":"8aef65131398","models/rts/jet_viper.json":"0f7f4e844768","models/rts/mbt_east.glb":"957b5632ce3d","models/rts/mbt_east.json":"08c594c4a31c","models/rts/mbt_k2.glb":"9d86b044819b","models/rts/mbt_k2.json":"affe718d5d5b","models/rts/mbt_west.glb":"e6eb43b16d69","models/rts/mbt_west.json":"4ebc6916fe1e","models/rts/mlrs_himars.glb":"dbc893478c0a","models/rts/mlrs_himars.json":"c362817eeb6f","models/rts/mlrs_homar.glb":"92cf492429b3","models/rts/mlrs_homar.json":"4bba18195e92","models/rts/mlrs_tornado.glb":"b3e91613468c","models/rts/mlrs_tornado.json":"ecbe5a8ee98c","models/rts/models.json":"2b3f1f8d1b40","models/rts/mortar_rak.glb":"d382cafb8703","models/rts/mortar_rak.json":"ffa75f87ae9a","models/rts/mortar_stryker.glb":"fa25a677c0fc","models/rts/mortar_stryker.json":"e3b1223865e8","models/rts/ruins/CREDITS.md":"86ed6b8b66fc","models/rts/ruins/ruins.glb":"36e0c45017fc","models/rts/truck_jelcz.glb":"17c665f6460c","models/rts/truck_jelcz.json":"07a7bd4e5ce8","models/rts/truck_kamaz.glb":"266d06861008","models/rts/truck_kamaz.json":"49027002d483","sounds/CREDITS.md":"c80ad877909c","sounds/aagun1.mp3":"72d7f7030f24","sounds/birds.mp3":"ed9671e07a0f","sounds/blast1.mp3":"455a3c4a1c3f","sounds/blast2.mp3":"4f06f7e13a0f","sounds/blast3.mp3":"54ec891db1ed","sounds/bomb1.mp3":"c632e81cc465","sounds/cannon1.mp3":"2768e2015ff4","sounds/cannon2.mp3":"5200b0502aa8","sounds/cannon3.mp3":"c91d2d29bfff","sounds/clang1.mp3":"5f64bb293a54","sounds/clang2.mp3":"1bcebe8b90ef","sounds/collapse1.mp3":"4578d3492faf","sounds/crickets.mp3":"4ef8eab5031c","sounds/fire.mp3":"a44321c2f431","sounds/gun1.mp3":"ed17ef701883","sounds/gun2.mp3":"0316c52bf347","sounds/gun3.mp3":"06a39fab3ff8","sounds/heli.mp3":"47f4a0569a01","sounds/hmg1.mp3":"07a7e2c5a4c0","sounds/hmg2.mp3":"72db75a2416d","sounds/howitzer1.mp3":"b90064e31873","sounds/howitzer2.mp3":"1c7878d9f84e","sounds/jet1.mp3":"0af0d316a192","sounds/jet2.mp3":"60a9cff31a04","sounds/mg1.mp3":"d81394643dcf","sounds/mg2.mp3":"467413274d2b","sounds/mg3.mp3":"ae76f4b5034f","sounds/mg4.mp3":"c00ebb92c6d8","sounds/mortar1.mp3":"8de09196256b","sounds/mortar2.mp3":"aaf264a66209","sounds/rain.mp3":"3bc50f7caf51","sounds/rifle1.mp3":"32c5311d018c","sounds/rifle2.mp3":"24189e46eb9f","sounds/rifle3.mp3":"28a3344f0570","sounds/rocket1.mp3":"4721dca81cc0","sounds/rocket2.mp3":"1f25ee57fda6","sounds/shell1.mp3":"99273bbb4912","sounds/shell2.mp3":"a3d4f8a3994a","sounds/shell3.mp3":"b72e63b207b7","sounds/tank.mp3":"e4902d05432b","sounds/thunder1.mp3":"fd240ce51fb9","sounds/thunder2.mp3":"248820d0de0a","sounds/truck.mp3":"d8cb0cd30f1c","sounds/us_engaging1.mp3":"fcb0b7dc261a","sounds/us_positive1.mp3":"323bb4ed9e83","sounds/us_roger1.mp3":"205724e7837c","sounds/us_roger2.mp3":"e880fe050d42","sounds/us_roger3.mp3":"d2456effbf0c","sounds/us_standby1.mp3":"ff653e48b488","sounds/us_wounded1.mp3":"1f1f13c96991","sounds/wind.mp3":"dae582f255e7","sounds/wreck1.mp3":"4fc3c3311cff","sounds/wreck2.mp3":"84955e250093","textures/decals/CREDITS.md":"89f916cfb223","textures/decals/crater.webp":"05f78c24c772","textures/decals/crater_n.webp":"cfa67c8482eb","textures/decals/scorch.webp":"d47d7dd29cf7","textures/ground/LICENSE.md":"aa33841d9bc7","textures/ground/asphalt_col.jpg":"2002a08f6a5e","textures/ground/asphalt_col_512.jpg":"cf832e18c0ea","textures/ground/asphalt_nrm.jpg":"d43588fbbe35","textures/ground/asphalt_nrm_512.jpg":"b202ef610f39","textures/ground/dry_col.jpg":"1c6808ac4f1e","textures/ground/dry_col_512.jpg":"feb8b852885f","textures/ground/dry_nrm.jpg":"704ef9b656a4","textures/ground/dry_nrm_512.jpg":"68a0c6d15034","textures/ground/forest_col.jpg":"b74a535c8fe4","textures/ground/forest_col_512.jpg":"69b3ef6a8d34","textures/ground/forest_nrm.jpg":"d817039d0d68","textures/ground/forest_nrm_512.jpg":"7e7fbecbb355","textures/ground/grass_col.jpg":"ff7e85057f84","textures/ground/grass_col_512.jpg":"502d80ef31a6","textures/ground/grass_nrm.jpg":"19c1f3d3eb0c","textures/ground/grass_nrm_512.jpg":"5a91bf7c2a8f","textures/ground/meadow_col.jpg":"271bb1071bf9","textures/ground/meadow_col_512.jpg":"fe281447b81b","textures/ground/meadow_nrm.jpg":"49d80bcb0757","textures/ground/meadow_nrm_512.jpg":"9dac5621351e","textures/ground/mud_col.jpg":"db38b6549e56","textures/ground/mud_col_512.jpg":"9e391abd3b79","textures/ground/mud_nrm.jpg":"c906c2ba44de","textures/ground/mud_nrm_512.jpg":"7796748b7090","textures/ground/rock_col.jpg":"4be607b333d9","textures/ground/rock_col_512.jpg":"67d9a8790b19","textures/ground/rock_nrm.jpg":"fee9445a8da5","textures/ground/rock_nrm_512.jpg":"a4fec49950d7","textures/ground/track_col.jpg":"2860aea79fa8","textures/ground/track_col_512.jpg":"adf328a1c302","textures/ground/track_nrm.jpg":"402f00ff5e7d","textures/ground/track_nrm_512.jpg":"5d444829813d"};
const CACHE = 'kurtyna-' + VERSION;
const REVISIONS = 'revisions.json';
const urlOf = (path) => new URL(path, self.registration.scope).href;
/** Tells every window of the game (controlled or not yet) how the download stands: the menu shows it. */
const tell = async (message) => {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })) client.postMessage(message);
};
/** A file from the network, tried again (after 1, 2, 4 s) when the connection drops: one lost file out of hundreds
 * would otherwise throw the whole download away. */
const download = async (url) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { cache: 'reload' });
      if (response.ok) return response;
      if (attempt >= 3) throw new Error(`${url}: ${response.status}`);
    } catch (error) {
      if (attempt >= 3) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const older = [];
      for (const name of await caches.keys()) {
        if (!name.startsWith('kurtyna-') || name === CACHE) continue;
        const old = await caches.open(name);
        const listed = await old.match(urlOf(REVISIONS));
        older.push({ cache: old, revisions: listed ? await listed.json() : {} });
      }
      const entries = Object.entries(FILES);
      let next = 0;
      let done = 0;
      let told = 0;
      const one = async () => {
        while (next < entries.length) {
          const [path, revision] = entries[next++];
          const url = urlOf(path);
          let response;
          for (const old of older) {
            if (old.revisions[path] !== revision) continue;
            response = await old.cache.match(url, { ignoreVary: true });
            if (response) break;
          }
          if (!response) response = await download(url);
          await cache.put(url, response);
          done++;
          if (done - told >= 10 || done === entries.length) {
            told = done;
            await tell({ type: 'offline-progress', done, total: entries.length });
          }
        }
      };
      // Six downloads at a time.
      try {
        await Promise.all(Array.from({ length: 6 }, one));
      } catch (error) {
        await tell({ type: 'offline-failed' });
        throw error;
      }
      await cache.put(urlOf(REVISIONS), new Response(JSON.stringify(FILES), { headers: { 'Content-Type': 'application/json' } }));
      await tell({ type: 'offline-ready' });
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('kurtyna-') && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'take-over') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const key = request.mode === 'navigate' ? urlOf('index.html') : request;
      // Whatever the request's headers: a module script asks with an Origin the stored copy's Vary would refuse.
      const kept = await cache.match(key, { ignoreSearch: true, ignoreVary: true });
      return kept ?? fetch(request);
    })(),
  );
});
