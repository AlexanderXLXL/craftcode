// ============================================================
// MINECRAFT SANDBOX – MAKECODE ARCADE + PAPER + CLOUDFLARE
// Required MakeCode extension:
// https://github.com/pelikhan/pxt-sockets
//
// IMPORTANT:
// - WebSockets from pxt-sockets work in the published GitHub Pages build,
//   not in the normal MakeCode simulator/editor preview.
// - Keep this project in JavaScript/TypeScript mode.
// - The project needs the custom assets listed in the README at the end.
// ============================================================

// -------------------- Cloudflare connection --------------------
const MC_WS_URL = "wss://minecraft-bridge.alexanderseidelxlxl.workers.dev/ws"
const MC_WORLD_ID = "mc2d-7f6d2b91-a45e-4e8d-9f31-cacfb2bdf4a7"
// Put here the SAME value as the Cloudflare Worker secret ARCADE_TOKEN.
// This token is visible in a published game. Use a separate, restricted token.
let MC_ARCADE_TOKEN: string = "6913d344573e737128287a88681be857f918c3a2a2972ac5d61f24141c29112c"

let mcSocket: WebSocket = null
let mcSocketConnecting = false
let bridgeConnected = false
let cloudConnected = false
let ConnectionText: TextSprite = null
let warningTimeRemaining = 0
let connectionAttemptMs = 0
let lastBridgeError = "Noch kein Verbindungsversuch"
let socketErrorSeen = false

// -------------------- Game objects and state --------------------
let Steve: Sprite = null
let Cursor: Sprite = null
let Inventory: Sprite = null
let Crafting_Menu: Sprite = null
let MenuState = 0 // 0 = no menu, 1 = inventory, 2 = crafting
let Side = 0
let timeOfDay = 15 // 0-59 daytime, 60-119 nighttime; full cycle = 2 minutes
let MinecraftPlayerIds: string[] = []
let MinecraftPlayerSprites: Sprite[] = []
let MinecraftNameTags: TextSprite[] = []

// -------------------- Inventory --------------------
let Dirt = 0
let Grass = 0
let Stone = 0
let Wood = 0
let Plank = 0
let Sand = 0
let Crafting_Table = 0
let Gravel = 0
let Brick = 0
let Furnace = 0
let Glass = 0
let Coal = 0
let Iron = 0
let Diamond = 0
let Cane = 0
let Stick = 0
let Pickaxe_Level = 0

// ============================================================
// 1. CLOUD FLARE / WEBSOCKET BRIDGE
// ============================================================
function createAutoTextSprite(text: string, outlineColor: number): TextSprite {
    const label = textsprite.create(text)
    label.setMaxFontHeight(8)
    label.setOutline(1, outlineColor)
    label.setFlag(SpriteFlag.RelativeToCamera, true)
    return label
}

function bridgeStatusLabel(): string {
    if (bridgeConnected) return "MINECRAFT ONLINE"
    if (cloudConnected) return "CLOUD OK - PAPER WARTET"
    return "CLOUD OFFLINE"
}

function showBridgeWarning(text: string) {
    if (!ConnectionText) return
    ConnectionText.setText(text)
    ConnectionText.setFlag(SpriteFlag.Invisible, false)
    ConnectionText.setFlag(SpriteFlag.RelativeToCamera, true)
    ConnectionText.x = scene.screenWidth() / 2
    ConnectionText.y = 12
    warningTimeRemaining = 5000
}

function showBridgeError(text: string) {
    lastBridgeError = text
    showBridgeWarning(text)
}

function setBridgeStatus(connected: boolean) {
    bridgeConnected = connected
    if (connected) {
        cloudConnected = true
        lastBridgeError = "Paper verbunden"
        showBridgeWarning("MINECRAFT ONLINE")
    } else if (cloudConnected) {
        showBridgeError("CLOUD OK - PAPER OFFLINE")
    } else {
        showBridgeError(lastBridgeError || "CLOUD VERBINDUNG FEHLER")
    }
}

function sendBridgeMessage(messageType: string, data: any = {}) {
    if (!bridgeConnected || !mcSocket || mcSocket.readyState != WebSocket.OPEN) return
    const packet: any = data
    packet.type = messageType
    packet.worldId = MC_WORLD_ID
    try {
        mcSocket.send(JSON.stringify(packet))
    } catch (error) {
        showBridgeError("SENDEN FEHLER: " + error)
        setBridgeStatus(false)
    }
}

function sendBlockSet(column: number, row: number, blockName: string) {
    sendBridgeMessage("block_set", { x: column, y: row, block: blockName })
}

function sendBlockBreak(column: number, row: number, blockName: string) {
    sendBridgeMessage("block_break", { x: column, y: row, block: blockName })
}

function connectMinecraftBridge() {
    if (mcSocketConnecting) return
    if (mcSocket && (mcSocket.readyState == WebSocket.OPEN || mcSocket.readyState == WebSocket.CONNECTING)) return

    if (MC_WS_URL.indexOf("wss://") != 0) {
        cloudConnected = false
        mcSocketConnecting = false
        showBridgeError("FEHLER: WORKER-URL MUSS WSS:// SEIN")
        return
    }
    if (!MC_ARCADE_TOKEN || MC_ARCADE_TOKEN == "HIER_DEINEN_ARCADE_TOKEN_EINTRAGEN" || MC_ARCADE_TOKEN == "PASTE_YOUR_ARCADE_TOKEN_HERE") {
        cloudConnected = false
        mcSocketConnecting = false
        showBridgeError("FEHLER: ARCADE_TOKEN FEHLT")
        return
    }

    mcSocketConnecting = true
    connectionAttemptMs = 0
    cloudConnected = false
    bridgeConnected = false
    socketErrorSeen = false
    showBridgeWarning("VERBINDE MIT CLOUD...")

    const socketUrl = MC_WS_URL
        + "?role=arcade"
        + "&room=" + MC_WORLD_ID
        + "&token=" + MC_ARCADE_TOKEN

    try {
        const newSocket = new WebSocket(socketUrl)
        mcSocket = newSocket
        newSocket.onopen = function () {
            if (mcSocket != newSocket) return
            mcSocketConnecting = false
            connectionAttemptMs = 0
            cloudConnected = true
            socketErrorSeen = false
            lastBridgeError = "Cloudflare WebSocket verbunden; warte auf Paper"
            showBridgeWarning("CLOUD OK - PAPER WARTET")
        }
        newSocket.onmessage = function (event) {
            if (mcSocket != newSocket) return
            let raw = ""
            if (typeof event.data == "string") raw = event.data
            else raw = event.data.toString()
            try {
                handleBridgePacket(JSON.parse(raw))
            } catch (error) {
                showBridgeError("FEHLER: BRIDGE-NACHRICHT UNGUELTIG")
            }
        }
        newSocket.onerror = function (event) {
            if (mcSocket != newSocket) return
            socketErrorSeen = true
            mcSocketConnecting = false
            connectionAttemptMs = 0
            cloudConnected = false
            bridgeConnected = false
            // pxt-sockets exposes only a generic error event here. Browser WebSockets
            // do not reveal the HTTP response (401/503/500) for a failed handshake.
            showBridgeError("SOCKET-FEHLER: CLOUDFLARE-LOGS PRUEFEN")
            // Important: pxt-sockets leaves readyState at CONNECTING on ERROR.
            // Close and clear this socket so the 5-second retry can create a new one.
            mcSocket = null
            try {
                if (newSocket.readyState != WebSocket.CLOSED) newSocket.close()
            } catch (closeError) {
                // The socket may already have been closed by the browser bridge.
            }
        }
        newSocket.onclose = function (event) {
            if (mcSocket == newSocket) mcSocket = null
            mcSocketConnecting = false
            connectionAttemptMs = 0
            cloudConnected = false
            bridgeConnected = false
            if (event && event.code && event.code != 1000) {
                if (event.code == 1006) {
                    showBridgeError("HANDSHAKE ABGEBROCHEN - WORKER-LOGS PRUEFEN")
                } else if (event.code == 1008) {
                    showBridgeError("ZUGRIFF ABGELEHNT - TOKEN/ROLLE PRUEFEN")
                } else if (event.code == 1011) {
                    showBridgeError("WORKER-FEHLER 1011 - LOGS PRUEFEN")
                } else {
                    showBridgeError("SOCKET GESCHLOSSEN: " + event.code)
                }
            } else if (socketErrorSeen) {
                showBridgeError("HANDSHAKE FEHLER - HTTP-STATUS IN CLOUDFLARE-LOGS")
            } else {
                showBridgeError("CLOUD VERBINDUNG GESCHLOSSEN")
            }
        }
    } catch (error) {
        mcSocketConnecting = false
        connectionAttemptMs = 0
        mcSocket = null
        cloudConnected = false
        showBridgeError("SOCKET START FEHLER: " + error)
    }
}

function startMinecraftBridge() {
    if (!ConnectionText) {
        ConnectionText = createAutoTextSprite("CLOUD OFFLINE", 2)
        ConnectionText.setFlag(SpriteFlag.Invisible, false)
    }
    if (MC_ARCADE_TOKEN == "HIER_DEINEN_ARCADE_TOKEN_EINTRAGEN" || MC_ARCADE_TOKEN == "PASTE_YOUR_ARCADE_TOKEN_HERE" || MC_ARCADE_TOKEN.length == 0) {
        showBridgeError("KONFIG-FEHLER: ARCADE_TOKEN FEHLT")
        return
    }
    if (MC_WS_URL.indexOf("wss://") != 0 || MC_WS_URL.indexOf("/ws") < 0) {
        showBridgeError("KONFIG-FEHLER: WORKER-URL PRUEFEN")
        return
    }
    showBridgeWarning("VERBINDE MIT CLOUD...")
    connectMinecraftBridge()
}

// Status-/Fehlertexte bleiben 5 Sekunden sichtbar. Ein WebSocket-Aufbau,
// der nach 10 Sekunden nicht fertig ist, wird als TIMEOUT angezeigt.
game.onUpdateInterval(100, function () {
    if (mcSocketConnecting) {
        connectionAttemptMs += 100
        if (warningTimeRemaining <= 1000) {
            showBridgeWarning("VERBINDE MIT CLOUD...")
        }
        if (connectionAttemptMs >= 10000) {
            mcSocketConnecting = false
            connectionAttemptMs = 0
            cloudConnected = false
            const timedOutSocket = mcSocket
            mcSocket = null
            if (timedOutSocket) {
                try {
                    timedOutSocket.close()
                } catch (error) {
                    // Ignore close errors during timeout handling.
                }
            }
            showBridgeError("TIMEOUT 10S - WORKER-LOGS PRUEFEN")
        }
    }

    if (warningTimeRemaining > 0) {
        warningTimeRemaining -= 100
        if (warningTimeRemaining <= 0) {
            warningTimeRemaining = 0
            if (ConnectionText) ConnectionText.setFlag(SpriteFlag.Invisible, true)
        }
    }
})

// Automatic reconnect every 5 seconds after a disconnect.
game.onUpdateInterval(5000, function () {
    if (!bridgeConnected && !mcSocketConnecting && (!mcSocket || mcSocket.readyState == WebSocket.CLOSED)) {
        connectMinecraftBridge()
    }
})

// ============================================================
// 2. TILE AND BLOCK HELPERS
// ============================================================
function blockImageForName(blockName: string): Image {
    if (blockName == "Dirt") return assets.tile`Dirt`
    if (blockName == "Grass") return assets.tile`Grass`
    if (blockName == "Stone") return assets.tile`Stone`
    if (blockName == "Wood") return assets.tile`Wood`
    if (blockName == "Plank") return assets.tile`Plank`
    if (blockName == "Sand") return assets.tile`Sand`
    if (blockName == "Crafting_Table") return assets.tile`Crafting Table`
    if (blockName == "Gravel") return assets.tile`Gravel`
    if (blockName == "Brick") return assets.tile`brick`
    if (blockName == "Furnace") return assets.tile`Furnace`
    if (blockName == "Glass") return assets.tile`Glass`
    if (blockName == "Coal") return assets.tile`Coal`
    if (blockName == "Iron") return assets.tile`Iron`
    if (blockName == "Diamond") return assets.tile`Diamond`
    if (blockName == "Cane") return assets.tile`Mushroom`
    if (blockName == "Water") return assets.tile`Water`
    if (blockName == "Lava") return assets.tile`Lava`
    return assets.tile`transparency16`
}

function blockNameAt(location: tiles.Location): string {
    if (tiles.tileAtLocationEquals(location, assets.tile`Dirt`)) return "Dirt"
    if (tiles.tileAtLocationEquals(location, assets.tile`Grass`)) return "Grass"
    if (tiles.tileAtLocationEquals(location, assets.tile`Stone`)) return "Stone"
    if (tiles.tileAtLocationEquals(location, assets.tile`Wood`)) return "Wood"
    if (tiles.tileAtLocationEquals(location, assets.tile`Plank`)) return "Plank"
    if (tiles.tileAtLocationEquals(location, assets.tile`Sand`)) return "Sand"
    if (tiles.tileAtLocationEquals(location, assets.tile`Crafting Table`)) return "Crafting_Table"
    if (tiles.tileAtLocationEquals(location, assets.tile`Gravel`)) return "Gravel"
    if (tiles.tileAtLocationEquals(location, assets.tile`brick`)) return "Brick"
    if (tiles.tileAtLocationEquals(location, assets.tile`Furnace`)) return "Furnace"
    if (tiles.tileAtLocationEquals(location, assets.tile`Glass`)) return "Glass"
    if (tiles.tileAtLocationEquals(location, assets.tile`Coal`)) return "Coal"
    if (tiles.tileAtLocationEquals(location, assets.tile`Iron`)) return "Iron"
    if (tiles.tileAtLocationEquals(location, assets.tile`Diamond`)) return "Diamond"
    if (tiles.tileAtLocationEquals(location, assets.tile`Mushroom`)) return "Cane"
    if (tiles.tileAtLocationEquals(location, assets.tile`Water`)) return "Water"
    if (tiles.tileAtLocationEquals(location, assets.tile`Lava`)) return "Lava"
    if (tiles.tileAtLocationEquals(location, assets.tile`Leaf`)) return "Leaf"
    if (tiles.tileAtLocationEquals(location, assets.tile`Plant`)) return "Plant"
    if (tiles.tileAtLocationEquals(location, assets.tile`Flower`)) return "Flower"
    return "Air"
}

function arcadeBlockNameFromPaper(value: string): string {
    let name = value.toLowerCase()
    while (name.indexOf("_") >= 0) name = name.replace("_", "")
    if (name == "dirt" || name == "coarsedirt") return "Dirt"
    if (name == "grassblock" || name == "grass") return "Grass"
    if (name == "stone" || name == "cobblestone") return "Stone"
    if (name == "oaklog" || name == "birchlog" || name == "sprucelog" || name == "wood") return "Wood"
    if (name == "oakplanks" || name == "birchplanks" || name == "spruceplanks" || name == "planks") return "Plank"
    if (name == "sand" || name == "redsand") return "Sand"
    if (name == "craftingtable") return "Crafting_Table"
    if (name == "gravel") return "Gravel"
    if (name == "bricks" || name == "brick") return "Brick"
    if (name == "furnace") return "Furnace"
    if (name == "glass") return "Glass"
    if (name == "coalore" || name == "deepslatecoalore" || name == "coal") return "Coal"
    if (name == "ironore" || name == "deepslateironore" || name == "iron") return "Iron"
    if (name == "diamondore" || name == "deepslatediamondore" || name == "diamond") return "Diamond"
    if (name == "mushroom" || name == "sugarcane") return "Cane"
    if (name == "water") return "Water"
    if (name == "lava") return "Lava"
    return "Unknown"
}

// ============================================================
// 3. INCOMING MESSAGES FROM PAPER
// ============================================================
function handleBridgePacket(packet: any) {
    if (!packet || typeof packet != "object") return
    if (packet.worldId && packet.worldId != MC_WORLD_ID) return

    if (packet.type == "bridge_status") {
        setBridgeStatus(packet.online == true)
        return
    }

    if (packet.type == "block_set" && packet.x != undefined && packet.y != undefined) {
        const column = Math.floor(parseInt("" + packet.x))
        const row = Math.floor(parseInt("" + packet.y))
        if (isNaN(column) || isNaN(row) || column < 0 || column >= 80 || row < 0 || row >= 40) return
        const arcadeName = arcadeBlockNameFromPaper("" + packet.block)
        if (arcadeName == "Unknown") return
        const location = tiles.getTileLocation(column, row)
        tiles.setTileAt(location, blockImageForName(arcadeName))
        tiles.setWallAt(location, arcadeName != "Water" && arcadeName != "Lava")
        return
    }

    if (packet.type == "block_break" && packet.x != undefined && packet.y != undefined) {
        const column = Math.floor(parseInt("" + packet.x))
        const row = Math.floor(parseInt("" + packet.y))
        if (isNaN(column) || isNaN(row) || column < 0 || column >= 80 || row < 0 || row >= 40) return
        const location = tiles.getTileLocation(column, row)
        tiles.setTileAt(location, assets.tile`transparency16`)
        tiles.setWallAt(location, false)
        return
    }

    if ((packet.type == "player_position" || packet.type == "player_leave") && packet.source == "paper") {
        const playerId = "" + (packet.playerId || packet.playerName || "minecraft-player")
        let playerIndex = -1
        for (let i = 0; i < MinecraftPlayerIds.length; i++) {
            if (MinecraftPlayerIds[i] == playerId) playerIndex = i
        }

        if (packet.type == "player_leave") {
            if (playerIndex >= 0) {
                MinecraftPlayerSprites[playerIndex].setFlag(SpriteFlag.Invisible, true)
                MinecraftNameTags[playerIndex].setFlag(SpriteFlag.Invisible, true)
            }
            return
        }

        if (playerIndex < 0) {
            MinecraftPlayerIds.push(playerId)
            MinecraftPlayerSprites.push(sprites.create(assets.image`Steve`, SpriteKind.Player))
            MinecraftNameTags.push(createAutoTextSprite("Minecraft-Spieler", 15))
            playerIndex = MinecraftPlayerIds.length - 1
        }

        MinecraftPlayerSprites[playerIndex].setFlag(SpriteFlag.Invisible, false)
        MinecraftNameTags[playerIndex].setFlag(SpriteFlag.Invisible, false)
        MinecraftPlayerSprites[playerIndex].x = Math.floor(parseInt("" + packet.x) * 16 + 8)
        MinecraftPlayerSprites[playerIndex].y = Math.floor(parseInt("" + packet.y) * 16 + 8)
        MinecraftNameTags[playerIndex].setText("" + (packet.playerName || "Minecraft-Spieler"))
        MinecraftNameTags[playerIndex].x = MinecraftPlayerSprites[playerIndex].x
        MinecraftNameTags[playerIndex].y = MinecraftPlayerSprites[playerIndex].y - 14
    }
}

// ============================================================
// 4. INVENTORY SAVE / LOAD
// ============================================================
function loadInventory() {
    Dirt = Math.max(0, settings.readNumber("mc.inv.dirt"))
    Grass = Math.max(0, settings.readNumber("mc.inv.grass"))
    Stone = Math.max(0, settings.readNumber("mc.inv.stone"))
    Wood = Math.max(0, settings.readNumber("mc.inv.wood"))
    Plank = Math.max(0, settings.readNumber("mc.inv.plank"))
    Sand = Math.max(0, settings.readNumber("mc.inv.sand"))
    Crafting_Table = Math.max(0, settings.readNumber("mc.inv.crafting_table"))
    Gravel = Math.max(0, settings.readNumber("mc.inv.gravel"))
    Brick = Math.max(0, settings.readNumber("mc.inv.brick"))
    Furnace = Math.max(0, settings.readNumber("mc.inv.furnace"))
    Glass = Math.max(0, settings.readNumber("mc.inv.glass"))
    Coal = Math.max(0, settings.readNumber("mc.inv.coal"))
    Iron = Math.max(0, settings.readNumber("mc.inv.iron"))
    Diamond = Math.max(0, settings.readNumber("mc.inv.diamond"))
    Cane = Math.max(0, settings.readNumber("mc.inv.cane"))
    Stick = Math.max(0, settings.readNumber("mc.inv.stick"))
    Pickaxe_Level = Math.max(0, Math.min(3, settings.readNumber("mc.inv.pickaxe_level")))
}

function saveInventory() {
    settings.writeNumber("mc.inv.dirt", Dirt)
    settings.writeNumber("mc.inv.grass", Grass)
    settings.writeNumber("mc.inv.stone", Stone)
    settings.writeNumber("mc.inv.wood", Wood)
    settings.writeNumber("mc.inv.plank", Plank)
    settings.writeNumber("mc.inv.sand", Sand)
    settings.writeNumber("mc.inv.crafting_table", Crafting_Table)
    settings.writeNumber("mc.inv.gravel", Gravel)
    settings.writeNumber("mc.inv.brick", Brick)
    settings.writeNumber("mc.inv.furnace", Furnace)
    settings.writeNumber("mc.inv.glass", Glass)
    settings.writeNumber("mc.inv.coal", Coal)
    settings.writeNumber("mc.inv.iron", Iron)
    settings.writeNumber("mc.inv.diamond", Diamond)
    settings.writeNumber("mc.inv.cane", Cane)
    settings.writeNumber("mc.inv.stick", Stick)
    settings.writeNumber("mc.inv.pickaxe_level", Pickaxe_Level)
}

function inventoryCount(index: number): number {
    if (index == 0) return Dirt
    if (index == 1) return Grass
    if (index == 2) return Stone
    if (index == 3) return Wood
    if (index == 4) return Plank
    if (index == 5) return Sand
    if (index == 6) return Crafting_Table
    if (index == 7) return Gravel
    if (index == 8) return Brick
    if (index == 9) return Furnace
    if (index == 10) return Glass
    if (index == 11) return Coal
    if (index == 12) return Iron
    if (index == 13) return Diamond
    if (index == 14) return Cane
    if (index == 15) return Stick
    return 0
}

function changeInventory(index: number, amount: number) {
    if (index == 0) Dirt = Math.max(0, Dirt + amount)
    else if (index == 1) Grass = Math.max(0, Grass + amount)
    else if (index == 2) Stone = Math.max(0, Stone + amount)
    else if (index == 3) Wood = Math.max(0, Wood + amount)
    else if (index == 4) Plank = Math.max(0, Plank + amount)
    else if (index == 5) Sand = Math.max(0, Sand + amount)
    else if (index == 6) Crafting_Table = Math.max(0, Crafting_Table + amount)
    else if (index == 7) Gravel = Math.max(0, Gravel + amount)
    else if (index == 8) Brick = Math.max(0, Brick + amount)
    else if (index == 9) Furnace = Math.max(0, Furnace + amount)
    else if (index == 10) Glass = Math.max(0, Glass + amount)
    else if (index == 11) Coal = Math.max(0, Coal + amount)
    else if (index == 12) Iron = Math.max(0, Iron + amount)
    else if (index == 13) Diamond = Math.max(0, Diamond + amount)
    else if (index == 14) Cane = Math.max(0, Cane + amount)
    else if (index == 15) Stick = Math.max(0, Stick + amount)
}

// ============================================================
// 5. BLOCK MINING AND PLACING
// ============================================================
function canMineBlock(blockName: string): boolean {
    if (blockName == "Stone" || blockName == "Brick" || blockName == "Coal") return Pickaxe_Level >= 1
    if (blockName == "Iron") return Pickaxe_Level >= 2
    if (blockName == "Diamond") return Pickaxe_Level >= 3
    return true
}

function collectBlock(blockName: string) {
    if (blockName == "Dirt") changeInventory(0, 1)
    else if (blockName == "Grass") changeInventory(1, 1)
    else if (blockName == "Stone") changeInventory(2, 1)
    else if (blockName == "Wood") changeInventory(3, 1)
    else if (blockName == "Plank") changeInventory(4, 1)
    else if (blockName == "Sand") changeInventory(5, 1)
    else if (blockName == "Crafting_Table") changeInventory(6, 1)
    else if (blockName == "Gravel") changeInventory(7, 1)
    else if (blockName == "Brick") changeInventory(8, 1)
    else if (blockName == "Furnace") changeInventory(9, 1)
    else if (blockName == "Glass") changeInventory(10, 1)
    else if (blockName == "Coal") changeInventory(11, 1)
    else if (blockName == "Iron") changeInventory(12, 1)
    else if (blockName == "Diamond") changeInventory(13, 1)
    else if (blockName == "Cane") changeInventory(14, 1)
    else if (blockName == "Plant" || blockName == "Flower" || blockName == "Leaf") changeInventory(14, 1)
}

function mineCursorTile() {
    const location = Cursor.tilemapLocation()
    const column = location.column
    const row = location.row
    const blockName = blockNameAt(location)
    if (blockName == "Air") return

    if (!canMineBlock(blockName)) {
        Steve.sayText("Du brauchst eine bessere Spitzhacke!", 1200, false)
        return
    }

    collectBlock(blockName)
    tiles.setTileAt(location, assets.tile`transparency16`)
    tiles.setWallAt(location, false)
    if (blockName != "Plant" && blockName != "Flower" && blockName != "Leaf") {
        sendBlockBreak(column, row, blockName)
    }
    saveInventory()
    music.play(music.melodyPlayable(music.knock), music.PlaybackMode.InBackground)
}

function placeInventoryBlock(index: number) {
    if (index == 15) {
        Steve.sayText("Stoecke kann man nicht platzieren.", 1000, false)
        return
    }
    if (inventoryCount(index) <= 0) {
        Steve.sayText("Nicht genug Bloecke!", 1000, false)
        return
    }

    let blockName = ""
    if (index == 0) blockName = "Dirt"
    else if (index == 1) blockName = "Grass"
    else if (index == 2) blockName = "Stone"
    else if (index == 3) blockName = "Wood"
    else if (index == 4) blockName = "Plank"
    else if (index == 5) blockName = "Sand"
    else if (index == 6) blockName = "Crafting_Table"
    else if (index == 7) blockName = "Gravel"
    else if (index == 8) blockName = "Brick"
    else if (index == 9) blockName = "Furnace"
    else if (index == 10) blockName = "Glass"
    else if (index == 11) blockName = "Coal"
    else if (index == 12) blockName = "Iron"
    else if (index == 13) blockName = "Diamond"
    else if (index == 14) blockName = "Cane"

    const location = Cursor.tilemapLocation()
    tiles.setTileAt(location, blockImageForName(blockName))
    tiles.setWallAt(location, true)
    changeInventory(index, -1)
    sendBlockSet(location.column, location.row, blockName)
    saveInventory()
}

// ============================================================
// 6. INVENTORY AND CRAFTING MENUS
// ============================================================
function closeOpenMenu() {
    if (MenuState == 1 && Inventory) miniMenu.close(Inventory)
    if (MenuState == 2 && Crafting_Menu) miniMenu.close(Crafting_Menu)
    MenuState = 0
    controller.moveSprite(Steve, 100, 0)
}

function openInventoryMenu() {
    if (MenuState != 0) return
    MenuState = 1
    controller.moveSprite(Steve, 0, 0)
    Inventory = miniMenu.createMenuFromArray([
        miniMenu.createMenuItem("Dirt: " + Dirt, assets.tile`Dirt`, Dirt <= 0),
        miniMenu.createMenuItem("Grass: " + Grass, assets.tile`Grass`, Grass <= 0),
        miniMenu.createMenuItem("Stone: " + Stone, assets.tile`Stone`, Stone <= 0),
        miniMenu.createMenuItem("Wood: " + Wood, assets.tile`Wood`, Wood <= 0),
        miniMenu.createMenuItem("Planks: " + Plank, assets.tile`Plank`, Plank <= 0),
        miniMenu.createMenuItem("Sand: " + Sand, assets.tile`Sand`, Sand <= 0),
        miniMenu.createMenuItem("Crafting Table: " + Crafting_Table, assets.tile`Crafting Table`, Crafting_Table <= 0),
        miniMenu.createMenuItem("Gravel: " + Gravel, assets.tile`Gravel`, Gravel <= 0),
        miniMenu.createMenuItem("Bricks: " + Brick, assets.tile`brick`, Brick <= 0),
        miniMenu.createMenuItem("Furnace: " + Furnace, assets.tile`Furnace`, Furnace <= 0),
        miniMenu.createMenuItem("Glass: " + Glass, assets.tile`Glass`, Glass <= 0),
        miniMenu.createMenuItem("Coal: " + Coal, assets.tile`Coal`, Coal <= 0),
        miniMenu.createMenuItem("Iron: " + Iron, assets.tile`Iron`, Iron <= 0),
        miniMenu.createMenuItem("Diamond: " + Diamond, assets.tile`Diamond`, Diamond <= 0),
        miniMenu.createMenuItem("Mushroom: " + Cane, assets.tile`Mushroom`, Cane <= 0),
        miniMenu.createMenuItem("Sticks: " + Stick, assets.tile`Stick`, Stick <= 0)
    ])
    miniMenu.setTitle(Inventory, "Inventar")
    miniMenu.setDimensions(Inventory, 150, 40)
    miniMenu.setMenuStyleProperty(Inventory, miniMenu.MenuStyleProperty.ScrollIndicatorColor, 1)
    miniMenu.setMenuStyleProperty(Inventory, miniMenu.MenuStyleProperty.Columns, 3)
    Inventory.setPosition(Steve.x, Steve.y + 35)

    miniMenu.onButtonPressed(Inventory, miniMenu.Button.A, function (selection, selectedIndex) {
        if (MenuState != 1) return
        placeInventoryBlock(selectedIndex)
        closeOpenMenu()
    })
}

function openCraftingMenu() {
    if (MenuState != 0) return
    MenuState = 2
    controller.moveSprite(Steve, 0, 0)
    const atCraftingTable = tiles.tileAtLocationEquals(Cursor.tilemapLocation(), assets.tile`Crafting Table`)
    const atFurnace = tiles.tileAtLocationEquals(Cursor.tilemapLocation(), assets.tile`Furnace`)

    Crafting_Menu = miniMenu.createMenu(
        miniMenu.createMenuItem("4 Planks <- 1 Wood", assets.tile`Plank`),
        miniMenu.createMenuItem("2 Sticks <- 2 Planks", assets.tile`Stick`),
        miniMenu.createMenuItem("Crafting Table <- 4 Planks", assets.tile`Crafting Table`),
        miniMenu.createMenuItem("2 Bricks <- 1 Gravel", assets.tile`brick`, !atFurnace),
        miniMenu.createMenuItem("Glass <- 1 Sand", assets.tile`Glass`, !atFurnace),
        miniMenu.createMenuItem("Furnace <- 8 Stone", assets.tile`Furnace`, !atCraftingTable),
        miniMenu.createMenuItem("Wood Pickaxe", assets.tile`Wood`, !atCraftingTable),
        miniMenu.createMenuItem("Stone Pickaxe", assets.tile`Stone`, !atCraftingTable),
        miniMenu.createMenuItem("Iron Pickaxe", assets.tile`Iron`, !atCraftingTable)
    )
    miniMenu.setTitle(Crafting_Menu, "Crafting")
    miniMenu.setDimensions(Crafting_Menu, 150, 40)
    miniMenu.setMenuStyleProperty(Crafting_Menu, miniMenu.MenuStyleProperty.ScrollIndicatorColor, 1)
    Crafting_Menu.setPosition(Steve.x, Steve.y + 35)

    miniMenu.onButtonPressed(Crafting_Menu, miniMenu.Button.A, function (selection, selectedIndex) {
        if (MenuState != 2) return
        const hasTable = tiles.tileAtLocationEquals(Cursor.tilemapLocation(), assets.tile`Crafting Table`)
        const hasFurnace = tiles.tileAtLocationEquals(Cursor.tilemapLocation(), assets.tile`Furnace`)
        let crafted = false

        if (selectedIndex == 0 && Wood >= 1) {
            Wood -= 1
            Plank += 4
            crafted = true
            Steve.sayText("4 Bretter hergestellt", 1000, true)
        } else if (selectedIndex == 1 && Plank >= 2) {
            Plank -= 2
            Stick += 2
            crafted = true
            Steve.sayText("2 Stoecke hergestellt", 1000, true)
        } else if (selectedIndex == 2 && Plank >= 4) {
            Plank -= 4
            Crafting_Table += 1
            crafted = true
            Steve.sayText("Werkbank hergestellt", 1000, true)
        } else if (selectedIndex == 3 && hasFurnace && Gravel >= 1) {
            Gravel -= 1
            Brick += 2
            crafted = true
            Steve.sayText("2 Ziegel hergestellt", 1000, true)
        } else if (selectedIndex == 4 && hasFurnace && Sand >= 1) {
            Sand -= 1
            Glass += 1
            crafted = true
            Steve.sayText("Glas hergestellt", 1000, true)
        } else if (selectedIndex == 5 && hasTable && Stone >= 8) {
            Stone -= 8
            Furnace += 1
            crafted = true
            Steve.sayText("Ofen hergestellt", 1000, true)
        } else if (selectedIndex == 6 && hasTable && Plank >= 3 && Stick >= 2 && Pickaxe_Level < 1) {
            Plank -= 3
            Stick -= 2
            Pickaxe_Level = 1
            crafted = true
            Steve.sayText("Holz-Spitzhacke hergestellt", 1000, true)
        } else if (selectedIndex == 7 && hasTable && Stone >= 3 && Stick >= 2 && Pickaxe_Level < 2) {
            Stone -= 3
            Stick -= 2
            Pickaxe_Level = 2
            crafted = true
            Steve.sayText("Stein-Spitzhacke hergestellt", 1000, true)
        } else if (selectedIndex == 8 && hasTable && Iron >= 3 && Stick >= 2 && Pickaxe_Level < 3) {
            Iron -= 3
            Stick -= 2
            Pickaxe_Level = 3
            crafted = true
            Steve.sayText("Eisen-Spitzhacke hergestellt", 1000, true)
        }

        if (!crafted) Steve.sayText("Rezept, Station oder Material fehlt!", 1200, false)
        saveInventory()
        closeOpenMenu()
    })
}

controller.B.onEvent(ControllerButtonEvent.Pressed, function () {
    if (MenuState == 0) openInventoryMenu()
    else closeOpenMenu()
})

controller.menu.onEvent(ControllerButtonEvent.Pressed, function () {
    if (MenuState == 0) openCraftingMenu()
    else closeOpenMenu()
})

// ============================================================
// 7. CONTROLS: MOVING CURSOR AND MINING
// ============================================================
controller.left.onEvent(ControllerButtonEvent.Pressed, function () {
    Cursor.x = Steve.x - 18
    Side = 0
})

controller.right.onEvent(ControllerButtonEvent.Pressed, function () {
    Cursor.x = Steve.x + 18
    Side = 1
})

// UP moves the cursor upward AND makes Steve jump when he is on the ground.
controller.up.onEvent(ControllerButtonEvent.Pressed, function () {
    if (MenuState != 0 || !Steve || !Cursor) return
    Cursor.y = Steve.y - 19
    if (Steve.isHittingTile(CollisionDirection.Bottom) &&
        !Steve.tileKindAt(TileDirection.Center, assets.tile`Water`)) {
        Steve.setVelocity(Steve.vx, -170)
    }
})

controller.A.onEvent(ControllerButtonEvent.Pressed, function () {
    if (MenuState == 0) mineCursorTile()
})

// ============================================================
// 8. DAY / NIGHT SKY – GENERATED IN CODE, NO SKY IMAGE REQUIRED
// ============================================================
function drawSkyCircle(target: Image, centerX: number, centerY: number, radius: number, color: number) {
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
            if (dx * dx + dy * dy <= radius * radius) {
                const pixelX = centerX + dx
                const pixelY = centerY + dy
                if (pixelX >= 0 && pixelX < scene.screenWidth() && pixelY >= 0 && pixelY < scene.screenHeight()) {
                    target.setPixel(pixelX, pixelY, color)
                }
            }
        }
    }
}

function updateMinecraftSky() {
    const width = scene.screenWidth()
    const height = scene.screenHeight()
    const sky = image.create(width, height)
    let upperColor = 8
    let lowerColor = 9
    const isDay = timeOfDay < 60

    if (timeOfDay < 42) {
        upperColor = 8
        lowerColor = 9
    } else if (timeOfDay < 60 || timeOfDay >= 102) {
        upperColor = 12
        lowerColor = 4
    } else {
        upperColor = 8
        lowerColor = 12
    }

    sky.fill(lowerColor)
    sky.fillRect(0, 0, width, Math.idiv(height * 3, 5), upperColor)

    if ((timeOfDay >= 42 && timeOfDay < 60) || timeOfDay >= 102) {
        sky.fillRect(0, Math.idiv(height * 3, 5), width, 10, 11)
        sky.fillRect(0, Math.idiv(height * 3, 5) + 10, width, 8, 4)
    } else if (isDay) {
        sky.fillRect(22, 23, 22, 4, 1)
        sky.fillRect(27, 19, 12, 5, 1)
        sky.fillRect(91, 35, 25, 4, 1)
        sky.fillRect(98, 31, 12, 5, 1)
    }

    if (timeOfDay >= 52 && timeOfDay < 114) {
        const starX = [8, 23, 38, 56, 73, 91, 108, 126, 145, 17, 48, 82, 119, 137, 31, 101, 63, 151]
        const starY = [12, 31, 8, 43, 17, 7, 29, 13, 39, 55, 24, 48, 52, 23, 6, 39, 34, 9]
        for (let i = 0; i < starX.length; i++) {
            if (starX[i] < width && starY[i] < height) sky.setPixel(starX[i], starY[i], 1)
        }
    }

    let progress = 0
    if (isDay) progress = timeOfDay / 60
    else progress = (timeOfDay - 60) / 60
    const orbX = 10 + Math.floor(progress * (width - 20))
    const orbY = 66 - Math.floor(Math.sin(progress * 3.14159) * 43)

    if (isDay) {
        drawSkyCircle(sky, orbX, orbY, 7, 4)
        drawSkyCircle(sky, orbX, orbY, 5, 5)
    } else {
        drawSkyCircle(sky, orbX, orbY, 6, 1)
        drawSkyCircle(sky, orbX + 3, orbY - 2, 5, upperColor)
    }
    scene.setBackgroundImage(sky)
}

// ============================================================
// 9. WORLD GENERATION
// ============================================================
function setWorldTile(column: number, row: number, tile: Image, isWall: boolean) {
    if (column < 0 || column >= 80 || row < 0 || row >= 40) return
    const location = tiles.getTileLocation(column, row)
    tiles.setTileAt(location, tile)
    tiles.setWallAt(location, isWall)
}

function generateWorld() {
    const seed = randint(1, 999)
    let surfaceY = 12

    for (let column = 0; column < 80; column++) {
        surfaceY = Math.round(12 + Math.sin(column * 0.12 + seed) * 3 + Math.sin(column * 0.4 + seed) * 1.5)
        surfaceY = Math.max(8, Math.min(16, surfaceY))

        if (surfaceY > 12) {
            for (let waterRow = 11; waterRow < surfaceY; waterRow++) {
                setWorldTile(column, waterRow, assets.tile`Water`, false)
            }
            if (Math.percentChance(15)) setWorldTile(column, surfaceY, assets.tile`Gravel`, true)
            else setWorldTile(column, surfaceY, assets.tile`Sand`, true)
        } else {
            setWorldTile(column, surfaceY, assets.tile`Grass`, true)
        }

        for (let dirtDepth = 1; dirtDepth <= 2; dirtDepth++) {
            setWorldTile(column, surfaceY + dirtDepth, assets.tile`Dirt`, true)
        }

        for (let depth = surfaceY + 3; depth < 40; depth++) {
            if (depth >= 33 && Math.percentChance(3)) setWorldTile(column, depth, assets.tile`Diamond`, true)
            else if (depth >= 26 && Math.percentChance(7)) setWorldTile(column, depth, assets.tile`Iron`, true)
            else if (depth >= 20 && Math.percentChance(13)) setWorldTile(column, depth, assets.tile`Coal`, true)
            else setWorldTile(column, depth, assets.tile`Stone`, true)
        }

        if (surfaceY <= 11 && Math.percentChance(25)) setWorldTile(column, surfaceY - 1, assets.tile`Plant`, false)
        else if (surfaceY <= 11 && Math.percentChance(5)) setWorldTile(column, surfaceY - 1, assets.tile`Flower`, false)
        else if (surfaceY == 12 && Math.percentChance(17)) setWorldTile(column, surfaceY - 1, assets.tile`Mushroom`, false)

        if (surfaceY <= 11 && Math.percentChance(10)) {
            for (let trunk = 0; trunk < 3; trunk++) {
                setWorldTile(column, surfaceY - 3 + trunk, assets.tile`Wood`, true)
            }
            const topY = surfaceY - 4
            for (let lx = 0; lx < 5; lx++) {
                for (let ly = 0; ly < 2; ly++) {
                    setWorldTile(column - 2 + lx, topY - ly, assets.tile`Leaf`, false)
                }
            }
            for (let lx2 = 0; lx2 < 3; lx2++) {
                setWorldTile(column - 1 + lx2, topY - 2, assets.tile`Leaf`, false)
            }
        }
    }

    // Small caves.
    for (let column2 = 0; column2 < 80; column2++) {
        for (let row2 = 20; row2 < 30; row2++) {
            if (Math.sin(column2 * 0.4 + seed) * Math.cos(row2 * 0.4 + seed) > 0.3) {
                setWorldTile(column2, row2, assets.tile`transparency16`, false)
            }
        }
        for (let row3 = 30; row3 < 35; row3++) {
            if (Math.sin(column2 * 0.4 + seed + 50) * Math.cos(row3 * 0.4 + seed + 50) > 0.7) {
                setWorldTile(column2, row3, assets.tile`Lava`, false)
            }
        }
    }
}

// ============================================================
// 10. START GAME
// ============================================================
loadInventory()
scene.setBackgroundColor(8)
updateMinecraftSky()
tiles.setCurrentTilemap(tilemap`Overworld`)
generateWorld()

Steve = sprites.create(assets.image`Steve`, SpriteKind.Player)
controller.moveSprite(Steve, 100, 0)
info.setLife(4)
scene.cameraFollowSprite(Steve)
Cursor = sprites.create(assets.image`Cursor`, SpriteKind.Food)

ConnectionText = createAutoTextSprite("", 2)
ConnectionText.setFlag(SpriteFlag.Invisible, true)
tiles.placeOnRandomTile(Steve, assets.tile`Grass`)
Steve.y -= 18

startMinecraftBridge()

// Autosave inventory.
game.onUpdateInterval(1000, function () {
    saveInventory()
})

// Repaint the sky every second and advance the 2-minute day/night cycle.
game.onUpdateInterval(1000, function () {
    timeOfDay = (timeOfDay + 1) % 120
    updateMinecraftSky()
})

// Periodic status-label positioning; only visible during 5-second messages.
game.onUpdateInterval(100, function () {
    if (ConnectionText) {
        ConnectionText.x = scene.screenWidth() / 2
        ConnectionText.y = 12
    }
})

// Lava damages the player once per second while standing in it.
game.onUpdateInterval(1000, function () {
    if (Steve && Steve.tileKindAt(TileDirection.Center, assets.tile`Lava`)) {
        info.changeLifeBy(-1)
        music.play(music.melodyPlayable(music.smallCrash), music.PlaybackMode.InBackground)
    }
})

// Gravity and swimming. This does not overwrite the jump velocity every frame.
game.onUpdateInterval(50, function () {
    if (!Steve || MenuState != 0) return

    if (Steve.tileKindAt(TileDirection.Center, assets.tile`Water`)) {
        if (controller.up.isPressed()) {
            Steve.vy = -65
        } else if (controller.down.isPressed()) {
            Steve.vy = 65
        } else {
            Steve.vy = 0
        }
    } else if (Steve.isHittingTile(CollisionDirection.Bottom)) {
        if (Steve.vy > 0) Steve.vy = 0
    } else {
        Steve.vy = Math.min(200, Steve.vy + 18)
    }
})

forever(function () {
    if (!Steve || !Cursor) return

    if (MenuState == 0) {
        if (Side == 1) Cursor.x = Steve.x + 18
        else Cursor.x = Steve.x - 18

        if (controller.down.isPressed()) Cursor.y = Steve.y + 19
        else if (controller.up.isPressed()) Cursor.y = Steve.y - 19
        else Cursor.y = Steve.y + 5

        grid.snap(Cursor)
    }
})


// SETUP REMINDER:
// 1. Install https://github.com/pelikhan/pxt-sockets as a MakeCode extension.
// 2. Replace HIER_DEINEN_ARCADE_TOKEN_EINTRAGEN with the Cloudflare ARCADE_TOKEN.
// 3. Publish through GitHub Pages and include the pxt-sockets custom.js script
//    inside the page <head>, as described by the extension README.
// 4. In Cloudflare, bind MC_ROOMS to the SQLite Durable Object class MinecraftRoom.
