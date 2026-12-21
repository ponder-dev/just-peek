'use strict';

/*
 * The open choices, in one place. SWITCHES.md says what each one decides, which
 * side is the default and why, and how to flip it. A choice a person might want
 * either way is also a window setting and a command line flag; the rest are
 * only a constant here. plan, engine, main and the command line read these and
 * decide nothing of their own.
 *
 * Plain values, no require, so the window's main side and the tests load it the
 * same way.
 */

/*
 * 1. The network exception. How much may be fetched for one look.
 *    'named'  (default, option 2 in PLAN.md): the address the person gives, and the
 *             picture and icon that page names. Nothing else.
 *    'ask'    (option 3): the same, and the window asks once per address before the
 *             first request. The command line never asks: there the address typed
 *             is the consent, so 'ask' has no flag.
 *    'never'  (option 1): no request at all; only pages on this computer. The window
 *             setting is "Pages on this computer only"; the flag is --no-fetch.
 */
const FETCH_MODES = ['named', 'ask', 'never'];
const FETCH_MODE = 'named';

/*
 * 1b. Option 4: also fetch the picture X reads first (twitter:image) when it differs
 *     from og:image, so the X card is exact. One more request, still only what the
 *     page names. On by default, because X reads twitter:image before og:image. Window
 *     setting "Use X's own picture"; flags --twitter-image and --no-twitter-image.
 */
const TWITTER_IMAGE = true;

/*
 * 2. How exact the cards may claim to be.
 *    false (default): all eight places, the ones not drawn from a published spec
 *             marked "close".
 *    true:    only the places with solid documentation (SOLID_PLACES). Window
 *             setting "Only places with solid documentation"; flag --solid-only.
 */
const SOLID_ONLY = false;
// Exactly the places plan.js marks sure (a test keeps the two together). PLAN.md's
// first list also named Discord and LinkedIn, and X once; their cards carry "close" notes, so
// they are not here (X's picture shape is not confirmed).
const SOLID_PLACES = ['facebook', 'google'];

/*
 * 1c. Who the page is fetched as. 'each' (default): every place's cards from the page as that
 *     place's own crawler is given it. A place's id: all of them from that crawler's view. 'plain':
 *     as Just Peek itself. Window setting "Fetch as"; flag --as.
 */
const FETCH_AS = 'each';

/* The word every saved folder carries after the name: "<name> (share cards)". */
const FOLDER_WORD = 'share cards';

module.exports = { FETCH_MODES, FETCH_MODE, FETCH_AS, TWITTER_IMAGE, SOLID_ONLY, SOLID_PLACES, FOLDER_WORD };
