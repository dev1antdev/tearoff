#include "lmu_node.h"
#include "lmu_source.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>

namespace
{
std::string ReadCString(const char *ptr, size_t maxLen)
{
  size_t len = 0;
  while (len < maxLen && ptr[len] != '\0')
    ++len;
  return std::string(ptr, len);
}

void SetString(Napi::Object &obj, const char *key, const char *ptr, size_t maxLen)
{
  obj.Set(key, Napi::String::New(obj.Env(), ReadCString(ptr, maxLen).c_str()));
}

void SetVect3(Napi::Object &obj, const char *key, const LMUVect3 &v)
{
  auto arr = Napi::Float64Array::New(obj.Env(), 3);
  arr[0] = v.x;
  arr[1] = v.y;
  arr[2] = v.z;
  obj.Set(key, arr);
}
} // namespace

Napi::Object LmuSdkNode::Init(Napi::Env env, Napi::Object exports)
{
  Napi::Function func = DefineClass(env, "LmuSdkNode", {
    InstanceMethod("start", &LmuSdkNode::Start),
    InstanceMethod("stop", &LmuSdkNode::Stop),
    InstanceMethod("isRunning", &LmuSdkNode::IsRunning),
    InstanceMethod("read", &LmuSdkNode::Read),
    InstanceMethod("readSession", &LmuSdkNode::ReadSession),
    InstanceMethod("readRest", &LmuSdkNode::ReadRest),
  });

  Napi::FunctionReference *constructor = new Napi::FunctionReference();
  *constructor = Napi::Persistent(func);
  env.SetInstanceData(constructor);

  exports.Set("LmuSdkNode", func);
  return exports;
}

LmuSdkNode::LmuSdkNode(const Napi::CallbackInfo &info)
  : Napi::ObjectWrap<LmuSdkNode>(info)
  , _snapshot{}
  , _hasSnapshot(false)
{
}

LmuSdkNode::~LmuSdkNode()
{
  Unmap();
}

Napi::Value LmuSdkNode::Start(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (IsLive())
    return Napi::Boolean::New(env, true);

  Unmap();

  if (!_source.open())
    return Napi::Boolean::New(env, false);

  CaptureSnapshot();
  _classIds.clear();
  return Napi::Boolean::New(env, true);
}

void LmuSdkNode::Unmap()
{
  _hasSnapshot = false;
  _source.close();
  _classIds.clear();
}

Napi::Value LmuSdkNode::Stop(const Napi::CallbackInfo &info)
{
  Unmap();
  return Napi::Boolean::New(info.Env(), true);
}

/**
 * The most recent recorded REST body for a path, or null.
 *
 * Only a tape has these. The live build returns null for everything, because
 * it reaches LMU's REST API over HTTP from the JS side; the tape build serves
 * what it recorded, which is what lets a recording reproduce a session whose
 * behaviour depended on it. See lmu_source.h.
 */
Napi::Value LmuSdkNode::ReadRest(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsString())
    return env.Null();

  const std::string path = info[0].As<Napi::String>().Utf8Value();
  std::string body;
  if (!_source.restBody(path, body))
    return env.Null();
  return Napi::String::New(env, body);
}

Napi::Value LmuSdkNode::IsRunning(const Napi::CallbackInfo &info)
{
  CaptureSnapshot();
  return Napi::Boolean::New(info.Env(), IsLive());
}

bool LmuSdkNode::IsLive() const
{
  if (!_hasSnapshot || _snapshot.generic.gameVersion <= 0)
    return false;

  return _source.isLive(_snapshot);
}

bool LmuSdkNode::CaptureSnapshot()
{
  // Coherence, retries and the live-window check belong to whichever source
  // this build linked; see lmu_source.h.
  if (!_source.capture(_snapshot))
    return false;

  _hasSnapshot = true;
  return true;
}

int LmuSdkNode::GetClassId(const char *className) const
{
  std::string name(className);
  auto it = _classIds.find(name);
  if (it != _classIds.end())
    return it->second;
  int id = static_cast<int>(_classIds.size());
  _classIds[name] = id;
  return id;
}

int LmuSdkNode::VehicleCount() const
{
  return std::clamp<int>(
      _snapshot.scoring.scoringInfo.mNumVehicles, 0, LMU_MAX_VEHICLES);
}

const LMUVehicleTelemetry *LmuSdkNode::GetPlayerTelemetry() const
{
  const auto &telem = _snapshot.telemetry;
  if (!telem.playerHasVehicle)
    return NULL;
  uint8_t idx = telem.playerVehicleIdx;
  if (idx >= LMU_MAX_VEHICLES)
    return NULL;
  return &telem.telemInfo[idx];
}

const LMUVehicleTelemetry *LmuSdkNode::GetVehicleTelemetryById(int id) const
{
  const int count = std::clamp<int>(
      _snapshot.telemetry.activeVehicles, 0, LMU_MAX_VEHICLES);
  for (int index = 0; index < count; ++index)
  {
    if (_snapshot.telemetry.telemInfo[index].mID == id)
      return &_snapshot.telemetry.telemInfo[index];
  }
  return NULL;
}

/**
 * The telemetry block the single-car fields of a read are taken from.
 *
 * read() and readSession() take one optional argument, a vehicle slot. With
 * none -- or undefined or null, which is how a caller with nothing to ask for
 * spells it -- the block is the player's, as it always was. With a slot it is
 * the block of the car in that slot, whoever is driving it: the sim writes a
 * block for every car, and the player's is only one of them.
 *
 * Anything else answers with no block at all rather than falling back to the
 * player's: a number that is not a whole slot in range, a slot with no car
 * in it, or an argument that is not a number. A caller that asked for one
 * car must never be handed another.
 */
const LMUVehicleTelemetry *LmuSdkNode::GetBlockTelemetry(
    const Napi::CallbackInfo &info,
    const LMUVehicleTelemetry *player) const
{
  if (info.Length() < 1 || info[0].IsUndefined() || info[0].IsNull())
    return player;
  if (!info[0].IsNumber())
    return NULL;

  const double slot = info[0].As<Napi::Number>().DoubleValue();
  if (!std::isfinite(slot) || slot != std::floor(slot))
    return NULL;
  if (slot < 0 || slot >= LMU_MAX_VEHICLES)
    return NULL;
  return GetVehicleTelemetryById(static_cast<int>(slot));
}

void LmuSdkNode::FillVehicleArrays(Napi::Object &out) const
{
  auto env = out.Env();
  const auto &scoring = _snapshot.scoring;
  const int count = VehicleCount();

  // Build arrays indexed by the vehicle's slot id (mID), so a given CarIdx
  // maps to the same slot every frame. 104 slots matches iRacing's fixed
  // 64-slot assumption closely enough: consumers iterate arr.length.
  int cap = 0;
  for (int i = 0; i < count; ++i)
  {
    const int id = scoring.vehScoringInfo[i].mID;
    if (id >= 0 && id < LMU_MAX_VEHICLES && id + 1 > cap)
      cap = id + 1;
  }

  auto ids = Napi::Int32Array::New(env, cap);
  auto isPlayer = Napi::Uint8Array::New(env, cap);
  // Who is driving each car, as scoring's mControl has it: 0 the player on
  // this machine, 1 the AI on this machine, 2 somebody on another machine,
  // 3 a replay. An empty slot reads 0 like every other array here.
  auto control = Napi::Uint8Array::New(env, cap);
  auto places = Napi::Int32Array::New(env, cap);
  auto lapDistPct = Napi::Float64Array::New(env, cap);
  if (cap > 0)
    std::fill(lapDistPct.Data(), lapDistPct.Data() + cap, -1.0);
  auto totalLaps = Napi::Int32Array::New(env, cap);
  auto bestLapTime = Napi::Float64Array::New(env, cap);
  auto lastLapTime = Napi::Float64Array::New(env, cap);
  auto inPits = Napi::Uint8Array::New(env, cap);
  auto inGarageStall = Napi::Uint8Array::New(env, cap);
  auto pitState = Napi::Uint8Array::New(env, cap);
  auto classId = Napi::Int32Array::New(env, cap);
  auto timeIntoLap = Napi::Float64Array::New(env, cap);
  auto estimatedLapTime = Napi::Float64Array::New(env, cap);
  auto timeBehindNext = Napi::Float64Array::New(env, cap);
  auto timeBehindLeader = Napi::Float64Array::New(env, cap);
  auto lapsBehindNext = Napi::Int32Array::New(env, cap);
  auto lapsBehindLeader = Napi::Int32Array::New(env, cap);
  auto qualification = Napi::Float64Array::New(env, cap);
  auto finishStatus = Napi::Int32Array::New(env, cap);
  auto individualPhase = Napi::Int32Array::New(env, cap);
  auto lapStartET = Napi::Float64Array::New(env, cap);
  auto sector = Napi::Int32Array::New(env, cap);
  auto flag = Napi::Uint8Array::New(env, cap);
  auto underYellow = Napi::Uint8Array::New(env, cap);
  auto bestSector1 = Napi::Float64Array::New(env, cap);
  auto bestSector2 = Napi::Float64Array::New(env, cap);
  auto lastSector1 = Napi::Float64Array::New(env, cap);
  auto lastSector2 = Napi::Float64Array::New(env, cap);
  auto curSector1 = Napi::Float64Array::New(env, cap);
  auto curSector2 = Napi::Float64Array::New(env, cap);
  auto telemetryAvailable = Napi::Uint8Array::New(env, cap);
  auto posX = Napi::Float64Array::New(env, cap);
  auto posZ = Napi::Float64Array::New(env, cap);
  auto oriX = Napi::Float64Array::New(env, cap);
  auto oriZ = Napi::Float64Array::New(env, cap);
  // Where the car sits across the road, from scoring: metres from the
  // (approximate) centre path, and the track edge on the car's own side from
  // that same path. A car is beyond the edge when |pathLateral| exceeds
  // trackEdge; both are 0 for a slot scoring has not described, which a
  // reader treats as "unknown" rather than "on the centreline".
  auto pathLateral = Napi::Float64Array::New(env, cap);
  auto trackEdge = Napi::Float64Array::New(env, cap);
  // From the 100 Hz telemetry block, unlike everything above it, which comes
  // from 5 Hz scoring. These are what let a consumer integrate an opponent's
  // lap position between scoring updates the way the player's already is.
  auto vehSpeed = Napi::Float64Array::New(env, cap);
  auto lapNumber = Napi::Int32Array::New(env, cap);
  auto elapsedTime = Napi::Float64Array::New(env, cap);
  // Four entries per slot, at id * 4 + wheel, in the sim's own wheel order
  // (FL, FR, RL, RR). Pre-filled with -1 rather than 0, because 0 is a real
  // compound: a car with no telemetry block this frame has to be
  // distinguishable from one on the first compound in the list.
  auto wheelCompounds = Napi::Int16Array::New(env, cap * 4);
  if (cap > 0)
    std::fill(wheelCompounds.Data(), wheelCompounds.Data() + cap * 4, -1);
  // Tread left per wheel, laid out like the compounds, as the sim publishes
  // it: a fraction, 1 for a new tyre. -1 for a car with no telemetry block.
  // Offline the sim writes it for every car; what it writes for a rival
  // online is for the reader to judge, not for this to hide.
  auto wheelWear = Napi::Float32Array::New(env, cap * 4);
  if (cap > 0)
    std::fill(wheelWear.Data(), wheelWear.Data() + cap * 4, -1.0f);
  // Track-limit infringements, counted in the sim's own steps rather than in
  // points: the divisor is mTrackLimitsStepsPerPoint on the scoring block.
  // -1 for a car with no telemetry block, since 0 steps is a clean car.
  auto trackLimitsSteps = Napi::Int16Array::New(env, cap);
  if (cap > 0)
    std::fill(trackLimitsSteps.Data(), trackLimitsSteps.Data() + cap, -1);
  // Fuel as the sim quantises it: a byte over 255, not a percentage. From
  // scoring, so every car in this loop has one and no sentinel is needed.
  // Outstanding penalties per car. A count, not a kind: scoring has no
  // field for which penalty it is. See lmu/penalty.ts for where the kind
  // comes from (see types/lmu/penalty.ts).
  auto numPenalties = Napi::Int32Array::New(env, cap);
  // Pit stops the sim has counted for each car. From scoring like the
  // penalties above, so every car in this loop has one and a slot with no car
  // reads 0, as its laps and its place do.
  auto numPitstops = Napi::Int32Array::New(env, cap);
  auto fuelFraction = Napi::Uint8Array::New(env, cap);
  // Virtual energy, already a fraction. From the telemetry block, so -1 where
  // a car has none this frame -- 0 is an empty battery, not a missing one.
  auto virtualEnergy = Napi::Float64Array::New(env, cap);
  if (cap > 0)
    std::fill(virtualEnergy.Data(), virtualEnergy.Data() + cap, -1.0);

  for (int i = 0; i < count; ++i)
  {
    const auto &v = scoring.vehScoringInfo[i];
    const int id = v.mID;
    if (id < 0 || id >= LMU_MAX_VEHICLES)
      continue;
    ids[id] = v.mID;
    isPlayer[id] = v.mIsPlayer ? 1 : 0;
    control[id] = v.mControl;
    places[id] = v.mPlace;
    lapDistPct[id] = scoring.scoringInfo.mLapDist > 0.0
        ? std::clamp(v.mLapDist / scoring.scoringInfo.mLapDist, 0.0, 1.0)
        : 0.0;
    totalLaps[id] = v.mTotalLaps;
    bestLapTime[id] = v.mBestLapTime;
    lastLapTime[id] = v.mLastLapTime;
    inPits[id] = v.mInPits ? 1 : 0;
    inGarageStall[id] = v.mInGarageStall ? 1 : 0;
    pitState[id] = v.mPitState;
    classId[id] = GetClassId(v.mVehicleClass);
    timeIntoLap[id] = v.mTimeIntoLap;
    estimatedLapTime[id] = v.mEstimatedLapTime;
    timeBehindNext[id] = v.mTimeBehindNext;
    timeBehindLeader[id] = v.mTimeBehindLeader;
    lapsBehindNext[id] = v.mLapsBehindNext;
    lapsBehindLeader[id] = v.mLapsBehindLeader;
    qualification[id] = v.mQualification;
    finishStatus[id] = v.mFinishStatus;
    individualPhase[id] = v.mIndividualPhase;
    lapStartET[id] = v.mLapStartET;
    sector[id] = v.mSector;
    flag[id] = v.mFlag;
    underYellow[id] = v.mUnderYellow ? 1 : 0;
    fuelFraction[id] = v.mFuelFraction;
    numPenalties[id] = v.mNumPenalties;
    numPitstops[id] = v.mNumPitstops;
    bestSector1[id] = v.mBestSector1;
    bestSector2[id] = v.mBestSector2;
    lastSector1[id] = v.mLastSector1;
    lastSector2[id] = v.mLastSector2;
    curSector1[id] = v.mCurSector1;
    curSector2[id] = v.mCurSector2;
    pathLateral[id] = v.mPathLateral;
    trackEdge[id] = v.mTrackEdge;
    const auto *telemetryVehicle = GetVehicleTelemetryById(id);
    if (telemetryVehicle != NULL)
    {
      telemetryAvailable[id] = 1;
      posX[id] = telemetryVehicle->mPos.x;
      posZ[id] = telemetryVehicle->mPos.z;
      oriX[id] = telemetryVehicle->mOri[2].x;
      oriZ[id] = telemetryVehicle->mOri[2].z;
      const double vx = telemetryVehicle->mLocalVel.x;
      const double vy = telemetryVehicle->mLocalVel.y;
      const double vz = telemetryVehicle->mLocalVel.z;
      vehSpeed[id] = std::sqrt(vx * vx + vy * vy + vz * vz);
      lapNumber[id] = telemetryVehicle->mLapNumber;
      elapsedTime[id] = telemetryVehicle->mElapsedTime;
      for (int wheel = 0; wheel < 4; ++wheel)
      {
        wheelCompounds[id * 4 + wheel] =
            telemetryVehicle->mWheels[wheel].mCompoundIndex;
        wheelWear[id * 4 + wheel] =
            static_cast<float>(telemetryVehicle->mWheels[wheel].mWear);
      }
      trackLimitsSteps[id] = telemetryVehicle->mTrackLimitsSteps;
      virtualEnergy[id] = telemetryVehicle->mVirtualEnergy;
    }
  }

  out.Set("vehIds", ids);
  out.Set("vehIsPlayer", isPlayer);
  out.Set("vehControl", control);
  out.Set("vehPlaces", places);
  out.Set("vehLapDistPct", lapDistPct);
  out.Set("vehTotalLaps", totalLaps);
  out.Set("vehBestLapTime", bestLapTime);
  out.Set("vehLastLapTime", lastLapTime);
  out.Set("vehInPits", inPits);
  out.Set("vehInGarageStall", inGarageStall);
  out.Set("vehPitState", pitState);
  out.Set("vehClass", classId);
  out.Set("vehTimeIntoLap", timeIntoLap);
  out.Set("vehEstimatedLapTime", estimatedLapTime);
  out.Set("vehTimeBehindNext", timeBehindNext);
  out.Set("vehTimeBehindLeader", timeBehindLeader);
  out.Set("vehLapsBehindNext", lapsBehindNext);
  out.Set("vehLapsBehindLeader", lapsBehindLeader);
  out.Set("vehQualification", qualification);
  out.Set("vehFinishStatus", finishStatus);
  out.Set("vehIndividualPhase", individualPhase);
  out.Set("vehLapStartET", lapStartET);
  out.Set("vehSector", sector);
  out.Set("vehFlag", flag);
  out.Set("vehUnderYellow", underYellow);
  out.Set("vehBestSector1", bestSector1);
  out.Set("vehBestSector2", bestSector2);
  out.Set("vehLastSector1", lastSector1);
  out.Set("vehLastSector2", lastSector2);
  out.Set("vehCurSector1", curSector1);
  out.Set("vehCurSector2", curSector2);
  out.Set("vehTelemetryAvailable", telemetryAvailable);
  out.Set("vehPosX", posX);
  out.Set("vehPosZ", posZ);
  out.Set("vehOriX", oriX);
  out.Set("vehOriZ", oriZ);
  out.Set("vehPathLateral", pathLateral);
  out.Set("vehTrackEdge", trackEdge);
  out.Set("vehSpeed", vehSpeed);
  out.Set("vehLapNumber", lapNumber);
  out.Set("vehElapsedTime", elapsedTime);
  out.Set("vehWheelCompounds", wheelCompounds);
  out.Set("vehWheelWear", wheelWear);
  out.Set("vehTrackLimitsSteps", trackLimitsSteps);
  out.Set("vehNumPenalties", numPenalties);
  out.Set("vehNumPitstops", numPitstops);
  out.Set("vehFuelFraction", fuelFraction);
  out.Set("vehVirtualEnergy", virtualEnergy);
}

Napi::Value LmuSdkNode::Read(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  auto out = Napi::Object::New(env);
  const bool captured = CaptureSnapshot();
  out.Set("running", captured && IsLive());

  if (!captured || !IsLive())
    return out;

  const auto &scoring = _snapshot.scoring.scoringInfo;

  out.Set("gameVersion", _snapshot.generic.gameVersion);
  // The sim's own session callbacks, as counters it bumps. LMU calls
  // EndSession when a session finishes -- which is the only unambiguous
  // statement that it did, and nothing was reading it.
  out.Set("sessionStartEvents", _snapshot.generic.events.SME_START_SESSION);
  out.Set("sessionEndEvents", _snapshot.generic.events.SME_END_SESSION);
  // Scoring's write counter, for telling a session that has stopped being
  // scored from one that is simply quiet.
  out.Set("scoringUpdates", _snapshot.generic.events.SME_UPDATE_SCORING);
  SetString(out, "trackName", scoring.mTrackName, sizeof(scoring.mTrackName));
  SetString(out, "playerName", scoring.mPlayerName, sizeof(scoring.mPlayerName));
  SetString(out, "serverName", scoring.mServerName, sizeof(scoring.mServerName));
  out.Set("session", scoring.mSession);
  out.Set("currentET", scoring.mCurrentET);
  out.Set("endET", scoring.mEndET);
  out.Set("maxLaps", scoring.mMaxLaps);
  out.Set("lapDist", scoring.mLapDist);
  out.Set("numVehicles", scoring.mNumVehicles);
  out.Set("gamePhase", scoring.mGamePhase);
  out.Set("yellowFlagState", scoring.mYellowFlagState);
  auto sectorFlags = Napi::Uint8Array::New(env, 3);
  for (size_t i = 0; i < 3; ++i)
    sectorFlags[i] = scoring.mSectorFlag[i];
  out.Set("sectorFlags", sectorFlags);
  out.Set("inRealtime", scoring.mInRealtime);
  out.Set("gameMode", scoring.mGameMode);
  out.Set("isFixedSetup", scoring.mIsFixedSetup);
  out.Set("maxPlayers", scoring.mMaxPlayers);
  out.Set("sessionTimeRemaining", scoring.mSessionTimeRemaining);
  out.Set("timeOfDay", scoring.mTimeOfDay);
  out.Set("trackGripLevel", scoring.mTrackGripLevel);
  // The scale of the track-limits penalty system: how many infringement steps
  // make one point, and how many make a penalty. Both are needed to read
  // mTrackLimitsSteps -- the steps alone have no meaning.
  out.Set("trackLimitsStepsPerPoint", scoring.mTrackLimitsStepsPerPoint);
  out.Set(
      "trackLimitsStepsPerPenalty", scoring.mTrackLimitsStepsPerPenalty);
  out.Set("cloudCoverage", scoring.mCloudCoverage);
  out.Set("raining", scoring.mRaining);
  out.Set("darkCloud", scoring.mDarkCloud);
  out.Set("ambientTemp", scoring.mAmbientTemp);
  out.Set("trackTemp", scoring.mTrackTemp);
  out.Set("minPathWetness", scoring.mMinPathWetness);
  out.Set("maxPathWetness", scoring.mMaxPathWetness);
  out.Set("avgPathWetness", scoring.mAvgPathWetness);
  SetVect3(out, "wind", scoring.mWind);
  // The start lights, as scoring counts them: the step the sequence is on and
  // how many red lights it has. Neither means anything without the other.
  out.Set("startLight", scoring.mStartLight);
  out.Set("numRedLights", scoring.mNumRedLights);
  // The force the sim is sending to the wheel, as a signed fraction of full
  // force. It lives on the generic block rather than on a car, so it is set
  // here and not in the player branch below.
  out.Set("ffbTorque", _snapshot.generic.FFBTorque);

  // What the sim says of the player, whichever block is read below.
  const auto *simPlayer = GetPlayerTelemetry();
  out.Set(
      "playerVehicleIdx",
      simPlayer != NULL ? simPlayer->mID : -1);
  out.Set("playerHasVehicle", _snapshot.telemetry.playerHasVehicle);
  out.Set("activeVehicles", _snapshot.telemetry.activeVehicles);

  // The car the single-car fields below describe: the player's, or the one
  // in the slot the caller asked for; see GetBlockTelemetry. The pointer
  // keeps the name `player` so that every field below reads the block that
  // was asked for, and so does a field added to this list later. blockSlot
  // says whose block it is, -1 for none.
  const auto *player = GetBlockTelemetry(info, simPlayer);
  out.Set("blockSlot", player != NULL ? player->mID : -1);

  if (player != NULL)
  {
    out.Set("gear", player->mGear);
    out.Set("engineRPM", player->mEngineRPM);
    out.Set("engineWaterTemp", player->mEngineWaterTemp);
    out.Set("engineOilTemp", player->mEngineOilTemp);
    out.Set("clutchRPM", player->mClutchRPM);
    out.Set("unfilteredThrottle", player->mUnfilteredThrottle);
    out.Set("unfilteredBrake", player->mUnfilteredBrake);
    out.Set("unfilteredSteering", player->mUnfilteredSteering);
    out.Set("unfilteredClutch", player->mUnfilteredClutch);
    out.Set("filteredThrottle", player->mFilteredThrottle);
    out.Set("filteredBrake", player->mFilteredBrake);
    out.Set("filteredSteering", player->mFilteredSteering);
    out.Set("filteredClutch", player->mFilteredClutch);
    out.Set("steeringShaftTorque", player->mSteeringShaftTorque);
    out.Set("fuel", player->mFuel);
    out.Set("fuelCapacity", player->mFuelCapacity);
    // Hypercars, LMDh and LMGT3 are energy-limited rather than
    // fuel-limited: the regulated budget is virtual energy, and fuel is
    // refilled as a consequence of it. So a car can hold litres and still
    // have nothing left to spend. The capacity this is a fraction of comes
    // from the REST API as maxVirtualEnergy; this is the part only shared
    // memory has.
    out.Set("virtualEnergy", player->mVirtualEnergy);
    out.Set("stateOfCharge", player->mStateOfCharge);
    out.Set("regen", player->mRegen);
    out.Set("engineMaxRPM", player->mEngineMaxRPM);
    out.Set("rearBrakeBias", player->mRearBrakeBias);
    out.Set("lapNumber", player->mLapNumber);
    out.Set("elapsedTime", player->mElapsedTime);
    out.Set("lapStartET", player->mLapStartET);
    out.Set("currentSector", player->mCurrentSector);
    out.Set("lapInvalidated", player->mLapInvalidated);
    out.Set("speedLimiterActive", player->mSpeedLimiterActive);
    out.Set("speedLimiter", player->mSpeedLimiter);
    out.Set("absActive", player->mABSActive);
    out.Set("tcActive", player->mTCActive);
    // Driver-adjustable dials, each with the top of its own scale.
    //
    // The max is what says whether the car has the control at all: a car
    // without the dial leaves both the setting and its max at 0, so without
    // the max every LMU car would look like it had every control, all of
    // them reading 0 and reported as switched off.
    out.Set("abs", player->mABS);
    out.Set("absMax", player->mABSMax);
    out.Set("tc", player->mTC);
    out.Set("tcMax", player->mTCMax);
    out.Set("tcSlip", player->mTCSlip);
    out.Set("tcSlipMax", player->mTCSlipMax);
    out.Set("tcCut", player->mTCCut);
    out.Set("tcCutMax", player->mTCCutMax);
    out.Set("motorMap", player->mMotorMap);
    out.Set("motorMapMax", player->mMotorMapMax);
    out.Set("migration", player->mMigration);
    out.Set("migrationMax", player->mMigrationMax);
    out.Set("frontAntiSway", player->mFrontAntiSway);
    out.Set("frontAntiSwayMax", player->mFrontAntiSwayMax);
    out.Set("rearAntiSway", player->mRearAntiSway);
    out.Set("rearAntiSwayMax", player->mRearAntiSwayMax);
    out.Set("ignitionStarter", player->mIgnitionStarter);
    out.Set("maxGears", player->mMaxGears);
    out.Set("visualSteeringWheelRange", player->mVisualSteeringWheelRange);
    out.Set("deltaBest", player->mDeltaBest);
    out.Set("batteryChargeFraction", player->mBatteryChargeFraction);
    out.Set("turboBoostPressure", player->mTurboBoostPressure);
    // Chassis, damage and hybrid state, exported exactly as the sim writes
    // it, for the same reason as the per-wheel detail below: what a unit or an
    // enum value means is decided in the mapper, where a spec can pin it
    // against a recording. The hybrid motor's units in particular are not
    // confirmed by any recording yet.
    out.Set("front3rdDeflection", player->mFront3rdDeflection);
    out.Set("rear3rdDeflection", player->mRear3rdDeflection);
    // The last impact stays in place until the next one replaces it, so a
    // new impact is a change of mLastImpactET, not a non-zero magnitude.
    out.Set("lastImpactET", player->mLastImpactET);
    out.Set("lastImpactMagnitude", player->mLastImpactMagnitude);
    SetVect3(out, "lastImpactPos", player->mLastImpactPos);
    auto dentSeverity = Napi::Uint8Array::New(env, 8);
    for (size_t i = 0; i < 8; ++i)
      dentSeverity[i] = player->mDentSeverity[i];
    out.Set("dentSeverity", dentSeverity);
    out.Set("detached", player->mDetached);
    out.Set("overheating", player->mOverheating);
    out.Set("electricBoostMotorState", player->mElectricBoostMotorState);
    out.Set("electricBoostMotorTorque", player->mElectricBoostMotorTorque);
    out.Set("electricBoostMotorRPM", player->mElectricBoostMotorRPM);
    out.Set(
        "electricBoostMotorTemperature",
        player->mElectricBoostMotorTemperature);
    out.Set(
        "electricBoostWaterTemperature",
        player->mElectricBoostWaterTemperature);
    // A byte over 255, like mFuelFraction: not a fraction and not a percentage.
    out.Set("liftAndCoastProgress", player->mLiftAndCoastProgress);
    out.Set("wiperState", player->mWiperState);
    out.Set("physicalSteeringWheelRange", player->mPhysicalSteeringWheelRange);
    SetString(out, "frontTireCompoundName", player->mFrontTireCompoundName, sizeof(player->mFrontTireCompoundName));
    SetString(out, "vehicleName", player->mVehicleName, sizeof(player->mVehicleName));
    SetVect3(out, "localAccel", player->mLocalAccel);

    auto tyreTemperature = Napi::Float64Array::New(env, 4);
    auto tyrePressure = Napi::Float64Array::New(env, 4);
    auto tyreWear = Napi::Float64Array::New(env, 4);
    auto brakePressure = Napi::Float64Array::New(env, 4);
    auto suspensionDeflection = Napi::Float64Array::New(env, 4);
    // Per-wheel detail for the tyre widget, exported exactly as the sim
    // publishes it: no unit conversion and no averaging. What each field
    // means is decided once, in mapTelemetry.ts, where a spec pins it against
    // a recorded session -- a conversion baked in here could only be checked
    // by rebuilding the addon.
    //
    // The three-zone arrays hold wheel * 3 + zone, and the zones are left,
    // centre and right as the car sees them, not inner and outer: on a left
    // wheel the left zone is the outer shoulder, on a right wheel the inner.
    auto tyreSurfaceTemperatureRaw = Napi::Float64Array::New(env, 12);
    auto tyreInnerLayerTemperatureRaw = Napi::Float64Array::New(env, 12);
    auto tyreCarcassTemperatureRaw = Napi::Float64Array::New(env, 4);
    auto tyreOptimalTemperatureRaw = Napi::Float64Array::New(env, 4);
    auto brakeTemperatureRaw = Napi::Float64Array::New(env, 4);
    // Per-wheel physics, raw for the same reason: metres, newtons, radians
    // and radians per second as the sim publishes them, and the static radius
    // in the whole centimetres its byte holds. mTireLoad is exported although
    // the sim leaves it at zero for every car recorded so far, so that a car
    // or a build that does fill it needs no new export.
    auto wheelRideHeight = Napi::Float64Array::New(env, 4);
    auto suspensionForce = Napi::Float64Array::New(env, 4);
    auto tyreLoad = Napi::Float64Array::New(env, 4);
    auto tyreVerticalDeflection = Napi::Float64Array::New(env, 4);
    auto wheelCamber = Napi::Float64Array::New(env, 4);
    auto wheelToe = Napi::Float64Array::New(env, 4);
    auto wheelRotation = Napi::Float64Array::New(env, 4);
    auto tyreStaticRadius = Napi::Uint8Array::New(env, 4);
    auto wheelSurfaceType = Napi::Uint8Array::New(env, 4);
    auto tyreFlat = Napi::Uint8Array::New(env, 4);
    auto wheelDetached = Napi::Uint8Array::New(env, 4);
    for (size_t i = 0; i < 4; ++i)
    {
      const auto &wheel = player->mWheels[i];
      tyreTemperature[i] =
          (wheel.mTemperature[0] + wheel.mTemperature[1] + wheel.mTemperature[2]) / 3.0 - 273.15;
      tyrePressure[i] = wheel.mPressure;
      tyreWear[i] = wheel.mWear;
      brakePressure[i] = wheel.mBrakePressure;
      suspensionDeflection[i] = wheel.mSuspensionDeflection;
      for (size_t zone = 0; zone < 3; ++zone)
      {
        tyreSurfaceTemperatureRaw[i * 3 + zone] = wheel.mTemperature[zone];
        tyreInnerLayerTemperatureRaw[i * 3 + zone] =
            wheel.mTireInnerLayerTemperature[zone];
      }
      tyreCarcassTemperatureRaw[i] = wheel.mTireCarcassTemperature;
      tyreOptimalTemperatureRaw[i] = wheel.mOptimalTemp;
      brakeTemperatureRaw[i] = wheel.mBrakeTemp;
      wheelRideHeight[i] = wheel.mRideHeight;
      suspensionForce[i] = wheel.mSuspForce;
      tyreLoad[i] = wheel.mTireLoad;
      tyreVerticalDeflection[i] = wheel.mVerticalTireDeflection;
      wheelCamber[i] = wheel.mCamber;
      wheelToe[i] = wheel.mToe;
      wheelRotation[i] = wheel.mRotation;
      tyreStaticRadius[i] = wheel.mStaticUndeflectedRadius;
      wheelSurfaceType[i] = wheel.mSurfaceType;
      tyreFlat[i] = wheel.mFlat ? 1 : 0;
      wheelDetached[i] = wheel.mDetached ? 1 : 0;
    }
    out.Set("tyreTemperature", tyreTemperature);
    out.Set("tyrePressure", tyrePressure);
    out.Set("tyreWear", tyreWear);
    out.Set("brakePressure", brakePressure);
    out.Set("suspensionDeflection", suspensionDeflection);
    out.Set("tyreSurfaceTemperatureRaw", tyreSurfaceTemperatureRaw);
    out.Set("tyreInnerLayerTemperatureRaw", tyreInnerLayerTemperatureRaw);
    out.Set("tyreCarcassTemperatureRaw", tyreCarcassTemperatureRaw);
    out.Set("tyreOptimalTemperatureRaw", tyreOptimalTemperatureRaw);
    out.Set("brakeTemperatureRaw", brakeTemperatureRaw);
    out.Set("wheelRideHeight", wheelRideHeight);
    out.Set("suspensionForce", suspensionForce);
    out.Set("tyreLoad", tyreLoad);
    out.Set("tyreVerticalDeflection", tyreVerticalDeflection);
    out.Set("wheelCamber", wheelCamber);
    out.Set("wheelToe", wheelToe);
    out.Set("wheelRotation", wheelRotation);
    out.Set("tyreStaticRadius", tyreStaticRadius);
    out.Set("wheelSurfaceType", wheelSurfaceType);
    out.Set("tyreFlat", tyreFlat);
    out.Set("wheelDetached", wheelDetached);

    double vx = player->mLocalVel.x;
    double vy = player->mLocalVel.y;
    double vz = player->mLocalVel.z;
    out.Set("speed", std::sqrt(vx * vx + vy * vy + vz * vz));
    SetVect3(out, "localVel", player->mLocalVel);
    SetVect3(out, "pos", player->mPos);
  }

  FillVehicleArrays(out);
  return out;
}

Napi::Value LmuSdkNode::ReadSession(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  Napi::Value base = Read(info);
  if (!base.IsObject())
    return Napi::Object::New(env);

  auto obj = base.As<Napi::Object>();
  if (!obj.Get("running").ToBoolean())
    return obj;

  const auto &scoring = _snapshot.scoring;
  const int count = VehicleCount();

  auto classes = Napi::Array::New(env, static_cast<size_t>(_classIds.size()));
  size_t ci = 0;
  for (const auto &entry : _classIds)
  {
    auto cls = Napi::Object::New(env);
    cls.Set("id", entry.second);
    cls.Set("name", entry.first);
    classes.Set(ci++, cls);
  }
  obj.Set("classes", classes);

  auto drivers = Napi::Array::New(env, count);
  for (int i = 0; i < count; ++i)
  {
    const auto &v = scoring.vehScoringInfo[i];
    auto d = Napi::Object::New(env);
    d.Set("id", v.mID);
    d.Set("isPlayer", v.mIsPlayer);
    d.Set("control", v.mControl);
    SetString(d, "name", v.mDriverName, sizeof(v.mDriverName));
    SetString(d, "vehicleName", v.mVehicleName, sizeof(v.mVehicleName));
    const auto *telemetryVehicle = GetVehicleTelemetryById(v.mID);
    if (telemetryVehicle != NULL)
    {
      SetString(d, "vehicleModel", telemetryVehicle->mVehicleModel, sizeof(telemetryVehicle->mVehicleModel));
      // The index and the name of the same compound, together. That pairing is
      // the only place the sim states what an index means, which is what lets
      // DriverTires be built without asking the REST API.
      SetString(d, "frontTireCompoundName", telemetryVehicle->mFrontTireCompoundName, sizeof(telemetryVehicle->mFrontTireCompoundName));
      SetString(d, "rearTireCompoundName", telemetryVehicle->mRearTireCompoundName, sizeof(telemetryVehicle->mRearTireCompoundName));
      d.Set("frontTireCompoundIndex", telemetryVehicle->mFrontTireCompoundIndex);
      d.Set("rearTireCompoundIndex", telemetryVehicle->mRearTireCompoundIndex);
    }
    SetString(d, "className", v.mVehicleClass, sizeof(v.mVehicleClass));
    SetString(d, "vehFilename", v.mVehFilename, sizeof(v.mVehFilename));
    d.Set("classId", GetClassId(v.mVehicleClass));
    d.Set("totalLaps", v.mTotalLaps);
    d.Set("sector", v.mSector);
    d.Set("finishStatus", v.mFinishStatus);
    d.Set("lapDist", v.mLapDist);
    d.Set("bestSector1", v.mBestSector1);
    d.Set("bestSector2", v.mBestSector2);
    d.Set("bestLapTime", v.mBestLapTime);
    d.Set("lastSector1", v.mLastSector1);
    d.Set("lastSector2", v.mLastSector2);
    d.Set("lastLapTime", v.mLastLapTime);
    d.Set("numPitstops", v.mNumPitstops);
    d.Set("numPenalties", v.mNumPenalties);
    d.Set("inPits", v.mInPits);
    d.Set("place", v.mPlace);
    d.Set("timeBehindNext", v.mTimeBehindNext);
    d.Set("lapsBehindNext", v.mLapsBehindNext);
    d.Set("timeBehindLeader", v.mTimeBehindLeader);
    d.Set("lapsBehindLeader", v.mLapsBehindLeader);
    d.Set("qualification", v.mQualification);
    d.Set("timeIntoLap", v.mTimeIntoLap);
    d.Set("estimatedLapTime", v.mEstimatedLapTime);
    d.Set("pitState", v.mPitState);
    d.Set("individualPhase", v.mIndividualPhase);
    d.Set("underYellow", v.mUnderYellow);
    d.Set("countLapFlag", v.mCountLapFlag);
    d.Set("inGarageStall", v.mInGarageStall);
    d.Set("pitLapDist", v.mPitLapDist);
    // As a string: a Steam64 id is up to ~7.7e16 and a JS number holds
    // integers exactly only to 2^53, so a double silently corrupts the last
    // few digits -- which is fatal for an id used as a lookup key.
    d.Set("steamId", std::to_string(v.mSteamID));
    d.Set("fuelFraction", v.mFuelFraction);
    SetVect3(d, "pos", v.mPos);
    SetVect3(d, "localVel", v.mLocalVel);
    drivers.Set(i, d);
  }
  obj.Set("drivers", drivers);
  return obj;
}

Napi::Object InitAll(Napi::Env env, Napi::Object exports)
{
  LmuSdkNode::Init(env, exports);
  return exports;
}

NODE_API_MODULE(NODE_GYP_MODULE_NAME, InitAll);