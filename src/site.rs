//! Sites: the devices found or added at one plant, with the name the user gave each, its profile
//! and what modbusio learnt about it. One JSON file per site in the data folder.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::access::Limits;
use crate::endpoint::RtsDirection;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Site {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub devices: Vec<SiteDevice>,
    /// The gateways a search found: the units behind them are a second step.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gateways: Vec<Gateway>,
    /// The serial ports whose adapter is driven by RTS, by port name. Kept here and not in the
    /// device keys: turning it on must not change the key of any device. A port not named has
    /// RTS off, as every site saved before had.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub rts: BTreeMap<String, RtsDirection>,
}

/// A TCP host that answered for a unit it does not reach (exception 0A or 0B): a gateway.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gateway {
    /// `10.0.0.9:502`
    pub address: String,
    /// Whether every unit behind it was asked once.
    #[serde(default)]
    pub units_searched: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SiteDevice {
    /// The device's key (`serial:COM3:9600:8E1/5`).
    pub key: String,
    #[serde(default)]
    pub name: String,
    /// The id of its profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    #[serde(default)]
    pub limits: Limits,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vendor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    /// What Report Server ID (0x11) told, in one line (`scan::server_id_text`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
}

impl SiteDevice {
    pub fn new(key: String) -> SiteDevice {
        SiteDevice {
            key,
            name: String::new(),
            profile: None,
            limits: Limits::default(),
            vendor: None,
            product: None,
            revision: None,
            server_id: None,
        }
    }
}

impl Site {
    pub fn device(&self, key: &str) -> Option<&SiteDevice> {
        self.devices.iter().find(|device| device.key == key)
    }

    pub fn device_mut(&mut self, key: &str) -> Option<&mut SiteDevice> {
        self.devices.iter_mut().find(|device| device.key == key)
    }

    /// Adds a device unless it is there; returns whether it was new.
    pub fn add(&mut self, device: SiteDevice) -> bool {
        if self.device(&device.key).is_some() {
            return false;
        }
        self.devices.push(device);
        true
    }

    /// Keeps a gateway the search found, once.
    pub fn add_gateway(&mut self, address: &str) {
        if !self
            .gateways
            .iter()
            .any(|gateway| gateway.address == address)
        {
            self.gateways.push(Gateway {
                address: address.to_string(),
                units_searched: false,
            });
        }
    }

    /// Marks the units behind a gateway of the site as searched.
    pub fn gateway_searched(&mut self, address: &str) {
        if let Some(gateway) = self
            .gateways
            .iter_mut()
            .find(|gateway| gateway.address == address)
        {
            gateway.units_searched = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_device_is_added_once() {
        let mut site = Site {
            id: "a".into(),
            name: "A".into(),
            ..Site::default()
        };
        assert!(site.add(SiteDevice::new("tcp:10.0.0.5:502/1".into())));
        assert!(!site.add(SiteDevice::new("tcp:10.0.0.5:502/1".into())));
        assert_eq!(site.devices.len(), 1);
    }

    #[test]
    fn an_old_site_file_without_limits_loads() {
        let site: Site = serde_json::from_str(
            r#"{"id":"a","name":"A","devices":[{"key":"tcp:10.0.0.5:502/1"}]}"#,
        )
        .expect("loads");
        assert_eq!(site.devices[0].limits, Limits::default());
        assert!(site.gateways.is_empty());
        assert!(
            site.rts.is_empty(),
            "a site saved before RTS loads with it off"
        );
    }

    #[test]
    fn the_rts_of_a_port_is_saved_only_when_on_and_loads_back() {
        let mut site = Site::default();
        assert!(!serde_json::to_string(&site).expect("saves").contains("rts"));
        site.rts.insert(
            "COM3".into(),
            RtsDirection {
                before_ms: 2,
                after_ms: 3,
            },
        );
        let saved = serde_json::to_string(&site).expect("saves");
        assert_eq!(serde_json::from_str::<Site>(&saved).expect("loads"), site);
    }

    #[test]
    fn a_gateway_is_kept_once_and_marked_when_its_units_were_searched() {
        let mut site = Site::default();
        site.add_gateway("10.0.0.9:502");
        site.add_gateway("10.0.0.9:502");
        site.gateway_searched("10.0.0.9:502");
        site.add_gateway("10.0.0.9:502");
        assert_eq!(
            site.gateways,
            [Gateway {
                address: "10.0.0.9:502".into(),
                units_searched: true
            }]
        );
    }
}
