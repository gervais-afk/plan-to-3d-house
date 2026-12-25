# tapir_schema.md — Signatures JSON vérifiées en direct (Archicad 30 build 3001 + Tapir 3.1.0)

Endpoint local : `POST http://127.0.0.1:19723` (`Content-Type: application/json`).

Enveloppe standard pour toute commande Tapir :
```json
{
  "command": "API.ExecuteAddOnCommand",
  "parameters": {
    "addOnCommandId": {
      "commandNamespace": "TapirCommand",
      "commandName": "<NOM_COMMANDE>"
    },
    "addOnCommandParameters": { ... }
  }
}
```

## 1. Vérifications système
- `API.IsAlive` (natif, sans `parameters`) → `{ "succeeded": true, "result": { "isAlive": true } }`
- `API.GetProductInfo` (natif) → `{ "version": 30, "buildNumber": 3001, "languageCode": "INT" }`
- `TapirCommand.GetAddOnVersion` → `{ "version": "3.1.0" }`
- `TapirCommand.GetProjectInfo` → `projectName`, `projectPath`, `isUntitled`, `isTeamwork`
- `TapirCommand.GetStories` → liste des niveaux (`index`, `level`, `height`, `name`, `ifcId`)
- `TapirCommand.GetFavoritesByType` → `{ "elementType": "Wall" | "Slab" | "Roof" | "Door" | "Window" }`
- `TapirCommand.GetAllElements` → `{}` (retourne tous les `elementId.guid`)
- `TapirCommand.DeleteElements` → `{ "elements": [{ "elementId": { "guid": "..." } }] }`

## 2. `CreateWalls` (vérifié ✅)
> ⚠️ Utiliser `begCoordinate` / `endCoordinate` / `zCoordinate` (et **non** `begC` / `endC`).
```json
{
  "wallsData": [
    {
      "begCoordinate": { "x": -3.9, "y": 5.75 },
      "endCoordinate": { "x": 5.2, "y": 5.75 },
      "zCoordinate": 0,
      "thickness": 0.25,
      "height": 2.8,
      "favoriteName": "Generic Exterior Wall"
    }
  ]
}
```

## 3. `CreateDoors` (vérifié ✅)
> ⚠️ Utiliser `ownerWallId` (et **non** `ownerElementId`).
```json
{
  "doorsData": [
    {
      "ownerWallId": { "guid": "<WALL_GUID>" },
      "centerOffset": 2.0,
      "width": 0.9,
      "height": 2.1,
      "sillHeight": 0.0,
      "favoriteName": "Entrance Door"
    }
  ]
}
```

## 4. `CreateWindows` (vérifié ✅)
```json
{
  "windowsData": [
    {
      "ownerWallId": { "guid": "<WALL_GUID>" },
      "centerOffset": 2.6,
      "width": 1.2,
      "height": 1.25,
      "sillHeight": 0.95,
      "favoriteName": "Sliding Window"
    }
  ]
}
```

## 5. `CreateColumns` (vérifié ✅)
```json
{
  "columnsData": [
    {
      "coordinates": { "x": -2.95, "y": -5.75, "z": 0 },
      "floorIndex": 0
    }
  ]
}
```

## 6. `CreateSlabs` (vérifié ✅)
```json
{
  "slabsData": [
    {
      "level": 0.0,
      "thickness": 0.20,
      "polygonCoordinates": [
        { "x": -5.75, "y": -4.90 },
        { "x": 5.75, "y": -4.90 },
        { "x": 5.75, "y": 5.75 },
        { "x": -5.75, "y": 5.75 }
      ]
    }
  ]
}
```

## 7. `CreateRoofs` (vérifié ✅)
> ⚠️ **Ne pas passer `favoriteName`** dans `CreateRoofs` sur Tapir 3.1.0 (rejeté par `additionalProperties`).
> ⚠️ **Toit à plusieurs pentes : ne pas passer `angle`** (réservé au toit à un pan, avec `pivotLine` ; sinon Archicad refuse le toit).
> La pente se donne dans `levels[].levelAngle`, en **radians** (22° = 0.383972).
> `polygonCoordinates` = contour des murs ; le débord se donne dans `eavesOverhang`.
> Toujours contrôler `elements[].error` : un refus est renvoyé dans la liste, comme un élément créé.
```json
{
  "roofsData": [
    {
      "level": 2.8,
      "thickness": 0.18,
      "structureType": "Basic",
      "eavesOverhang": 0.65,
      "levels": [{ "levelHeight": 10, "levelAngle": 0.383972 }],
      "polygonCoordinates": [
        { "x": -3.9, "y": 5.75 },
        { "x": 5.2, "y": 5.75 },
        { "x": 5.2, "y": -4.9 },
        { "x": -3.9, "y": -4.9 }
      ]
    }
  ]
}
```

## 8. `CreateZones` (vérifié ✅)
```json
{
  "zonesData": [
    {
      "floorIndex": 0,
      "name": "SÉJOUR",
      "numberStr": "living",
      "stampPosition": { "x": -0.375, "y": -1.825 },
      "geometry": {
        "polygonCoordinates": [
          { "x": -2.6, "y": 0.5 },
          { "x": 1.85, "y": 0.5 },
          { "x": 1.85, "y": -4.15 },
          { "x": -2.6, "y": -4.15 }
        ]
      }
    }
  ]
}
```

## Référence de mise en œuvre validée
- Script Node.js complet testé (`villa-serena` : 22 murs, 9 portes, 12 fenêtres, 3 poteaux, 2 dalles, 1 toiture 22°, 13 zones en `17,13 s`) : `tools/archicam-to-archicad.cjs`.
