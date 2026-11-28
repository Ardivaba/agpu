// The interface's components: the profile (settings and the player's look, kept between runs), the title and pause, the settings page, the wardrobe, the tutorials, the HUD.
export default function ({ add }) {
  add({ name: 'profile', position: [0, 0, 0], components: [{ type: 'Profile' }] });
  add({ name: 'look', position: [0, 0, 0], components: [{ type: 'Look' }] });
  add({ name: 'menu', position: [0, 0, 0], components: [{ type: 'Menu' }] });
  add({ name: 'settings', position: [0, 0, 0], components: [{ type: 'Settings' }] });
  add({ name: 'wardrobe', position: [0, 0, 0], components: [{ type: 'Wardrobe' }] });
  add({ name: 'tutorial', position: [0, 0, 0], components: [{ type: 'Tutorial' }] });
  add({ name: 'hud', position: [0, 0, 0], components: [{ type: 'Hud' }] });
}
