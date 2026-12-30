"""Lists/entities created after setup get their entities without a restart.

async_setup_entry in todo.py and sensor.py must register a coordinator
listener that adds entities for lists and persons that appear later (in the
add-on, or via ha_lists.create_list), not only for the ones that existed at
setup.
"""

import asyncio
import importlib.util
import os
import sys
import types
from types import SimpleNamespace

import test_todo_errors as tt  # loads todo.py with stubs; reuse it here

todo_mod = tt.todo_mod


def _module(name, **attrs):
    mod = sys.modules.get(name) or types.ModuleType(name)
    for key, value in attrs.items():
        if not hasattr(mod, key):
            setattr(mod, key, value)
    sys.modules[name] = mod
    return mod


# Load sensor.py the same way test_todo_errors.py loads todo.py: stub the HA
# pieces it imports at module level, then exec it as a submodule of a bare
# package so relative imports resolve without a full HA install.
_module("homeassistant.components.sensor", SensorEntity=object)
_PKG = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
_PKG_NAME = "ha_lists_sensor_under_test"
_pkg = types.ModuleType(_PKG_NAME)
_pkg.__path__ = [_PKG]
sys.modules[_PKG_NAME] = _pkg
sys.modules[f"{_PKG_NAME}.coordinator"] = types.SimpleNamespace(ListsCoordinator=object)
_spec = importlib.util.spec_from_file_location(
    f"{_PKG_NAME}.sensor", os.path.join(_PKG, "sensor.py")
)
sensor_mod = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = sensor_mod
_spec.loader.exec_module(sensor_mod)


def _setup(module, data):
    """Run async_setup_entry against a fake coordinator/entry.

    Returns (added, listeners): added is the list of entities handed to
    async_add_entities (accumulated), listeners the coordinator callbacks the
    integration registered via async_add_listener.
    """
    listeners = []
    coord = SimpleNamespace(
        data=data,
        addon_url="http://addon",
        async_add_listener=lambda cb, *a: listeners.append(cb) or (lambda: None),
    )
    entry = SimpleNamespace(entry_id="e1", async_on_unload=lambda f: None)
    hass = SimpleNamespace(data={"ha_lists": {"e1": coord}})
    added = []
    asyncio.run(
        module.async_setup_entry(hass, entry, lambda ents, *a: added.extend(ents))
    )
    return added, listeners


def _refresh(listeners):
    for cb in listeners:
        cb()


def _lists_data():
    return {"lists": [{"id": 1, "name": "Home", "archived": False}], "persons": [], "items": []}


def _persons_data():
    return {
        "lists": [],
        "persons": [{"entity_id": "person.alice", "name": "Alice", "active": True}],
        "items": [],
    }


# --- todo.py ----------------------------------------------------------------


def test_list_created_after_setup_gets_a_todo_entity():
    coord_data = _lists_data()
    added, listeners = _setup(todo_mod, coord_data)
    assert [e._list_id for e in added] == [1]

    # Later: "make a list called Garden" (voice, or the add-on UI).
    coord_data["lists"].append({"id": 2, "name": "Garden", "archived": False})
    _refresh(listeners)
    list_ids = [e._list_id for e in added]
    assert list_ids.count(2) == 1, f"new list added {list_ids.count(2)} times: {list_ids}"
    assert list_ids.count(1) == 1, f"existing list re-added: {list_ids}"

    # An archived list created later gets no entity.
    coord_data["lists"].append({"id": 3, "name": "Attic", "archived": True})
    _refresh(listeners)
    assert [e._list_id for e in added] == [1, 2]


def test_person_todo_created_after_setup():
    coord_data = _persons_data()
    added, listeners = _setup(todo_mod, coord_data)
    assert [e._person_id for e in added] == ["person.alice"]

    coord_data["persons"].append({"entity_id": "person.bob", "name": "Bob", "active": True})
    _refresh(listeners)
    person_ids = [e._person_id for e in added]
    assert person_ids.count("person.bob") == 1, f"new person entities: {person_ids}"
    assert person_ids.count("person.alice") == 1, f"existing person re-added: {person_ids}"

    coord_data["persons"].append({"entity_id": "person.carol", "name": "Carol", "active": False})
    _refresh(listeners)
    assert [e._person_id for e in added] == ["person.alice", "person.bob"]


def test_renamed_list_reaches_todo_entity_name():
    data = {"lists": [{"id": 1, "name": "Groceries", "icon": "🛒", "archived": False}],
            "persons": [], "todo_items": []}
    coord = SimpleNamespace(data=data, addon_url="http://addon")
    entry = SimpleNamespace(entry_id="e1")
    ent = todo_mod.ListsListTodo(coord, entry, data["lists"][0])
    assert ent.name == "Lists 🛒 Groceries"
    unique_id = ent._attr_unique_id

    # User renames the list in the Lists app; next poll brings the new name.
    data["lists"] = [{"id": 1, "name": "Shopping", "icon": "🛒", "archived": False}]
    assert ent.name == "Lists 🛒 Shopping"
    assert ent._attr_unique_id == unique_id


def test_todo_entity_name_falls_back_when_list_missing():
    data = {"lists": [{"id": 1, "name": "Groceries", "icon": "🛒", "archived": False}],
            "persons": [], "todo_items": []}
    coord = SimpleNamespace(data=data, addon_url="http://addon")
    entry = SimpleNamespace(entry_id="e1")
    ent = todo_mod.ListsListTodo(coord, entry, data["lists"][0])

    # The list disappears from coordinator data (renamed away, archived mid-poll,
    # or data not loaded yet): the entity keeps its construction-time name.
    data["lists"] = []
    assert ent.name == "Lists 🛒 Groceries"


def test_todo_entity_is_available_only_while_its_list_is_live():
    home = {"id": 1, "name": "Home", "archived": False}
    coord = SimpleNamespace(data=None, addon_url="http://addon", last_update_success=True)
    ent = todo_mod.ListsListTodo(coord, SimpleNamespace(entry_id="e1"), home)
    assert not ent.available  # nothing fetched yet

    coord.data = {"lists": [home]}
    assert ent.available
    coord.last_update_success = False
    assert not ent.available
    coord.last_update_success = True

    coord.data = {"lists": []}  # deleted, or archived: /api/lists/ leaves both out
    assert not ent.available
    coord.data = {"lists": [home]}  # taken out of the archive
    assert ent.available


# --- sensor.py ---------------------------------------------------------------


def test_person_sensor_created_after_setup():
    coord_data = {"lists": [], "persons": [], "items": []}
    added, listeners = _setup(sensor_mod, coord_data)
    assert [type(e).__name__ for e in added] == ["ListsOverdueSensor", "ListsOpenSensor"]

    coord_data["persons"].append({"entity_id": "person.bob", "name": "Bob", "active": True})
    _refresh(listeners)
    _refresh(listeners)  # a second refresh must not duplicate the entity
    person_sensors = [e for e in added if isinstance(e, sensor_mod.ListsPersonOpenSensor)]
    assert [e._person_id for e in person_sensors] == ["person.bob"]

    coord_data["persons"].append({"entity_id": "person.carol", "name": "Carol", "active": False})
    _refresh(listeners)
    person_sensors = [e for e in added if isinstance(e, sensor_mod.ListsPersonOpenSensor)]
    assert [e._person_id for e in person_sensors] == ["person.bob"]

    # The two fixed sensors were added once, at setup only.
    assert [type(e).__name__ for e in added].count("ListsOverdueSensor") == 1
    assert [type(e).__name__ for e in added].count("ListsOpenSensor") == 1